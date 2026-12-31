import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';
import { resumeCall, type CallDecision, type PendingCall } from '../shared/pending-call.ts';

// The stored form of a call a turn had in flight.
// It carries the decision inputs, plus what a resumed turn needs to recognise the same call.
// That is the attempt count and the idempotency key.
export type StoredCall = PendingCall & { attempt: number; idempotencyKey: string };

// A call the gate refused: what it was, what it would have acted on, and the reason it was stopped.
export type BlockedCall = {
  id: string;
  tool: string;
  kind: PendingCall['kind'];
  target: string;
  /*
   * The arguments it would have run with. An answer to the question that followed is bound to them,
   * because an approval matched on action and target alone spends a person's yes on something they
   * did not name.
   */
  args: Record<string, unknown>;
  reason: string;
  idempotencyKey: string;
};

export function createPendingCalls(options: { pool: Pool; ownerId: string }) {
  const { pool, ownerId } = options;

  async function initialize() {
    await transaction(async (client) => {
      await lockSetup(client, 'pending-tool-calls-schema');
      await client.query(`CREATE TABLE IF NOT EXISTS pending_tool_calls (
        owner_id text NOT NULL,
        turn_id uuid NOT NULL,
        call_id text NOT NULL,
        tool text NOT NULL,
        kind text NOT NULL,
        status text NOT NULL,
        attempt integer NOT NULL DEFAULT 1,
        idempotency_key text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (owner_id, turn_id, call_id))`);
      /*
       * A call the autonomy gate refused before it ran. The row keeps what it wanted to do and why
       * it was stopped, so a turn blocked while no approval store exists is still visible later.
       */
      await client.query(`ALTER TABLE pending_tool_calls
        ADD COLUMN IF NOT EXISTS target text NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS args jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS reason text`);
    }, pool);
  }

  async function record(turnId: string, call: StoredCall) {
    await transaction(async (client) => {
      await client.query(
        `INSERT INTO pending_tool_calls(owner_id,turn_id,call_id,tool,kind,status,attempt,idempotency_key)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (owner_id,turn_id,call_id) DO UPDATE SET
           tool=EXCLUDED.tool,kind=EXCLUDED.kind,status=EXCLUDED.status,
           attempt=pending_tool_calls.attempt+1,
           idempotency_key=pending_tool_calls.idempotency_key,
           updated_at=now()`,
        [
          ownerId,
          turnId,
          call.id,
          call.tool,
          call.kind,
          call.status,
          call.attempt,
          call.idempotencyKey,
        ],
      );
    }, pool);
  }

  async function recordBlocked(turnId: string, call: BlockedCall) {
    await transaction(async (client) => {
      await client.query(
        `INSERT INTO pending_tool_calls(owner_id,turn_id,call_id,tool,kind,status,attempt,idempotency_key,target,args,reason)
         VALUES($1,$2,$3,$4,$5,'refused',1,$6,$7,$8::jsonb,$9)
         ON CONFLICT (owner_id,turn_id,call_id) DO NOTHING`,
        [
          ownerId,
          turnId,
          call.id,
          call.tool,
          call.kind,
          call.idempotencyKey,
          call.target,
          JSON.stringify(call.args ?? {}),
          call.reason,
        ],
      );
    }, pool);
  }

  async function setStatus(turnId: string, callId: string, status: PendingCall['status']) {
    await transaction(async (client) => {
      await client.query(
        `UPDATE pending_tool_calls SET status=$1, updated_at=now()
         WHERE owner_id=$2 AND turn_id=$3 AND call_id=$4`,
        [status, ownerId, turnId, callId],
      );
    }, pool);
  }

  async function clear(turnId: string) {
    await transaction(async (client) => {
      /*
       * Refused rows stay: they are the record of what a turn wanted to do and could not, and
       * clearing the turn's in-flight calls must not erase it.
       */
      await client.query(
        `DELETE FROM pending_tool_calls WHERE owner_id=$1 AND turn_id=$2 AND status <> 'refused'`,
        [ownerId, turnId],
      );
    }, pool);
  }

  async function load(turnId: string): Promise<StoredCall[]> {
    const { rows } = await pool.query<{
      call_id: string;
      tool: string;
      kind: StoredCall['kind'];
      status: StoredCall['status'];
      attempt: number;
      idempotency_key: string;
    }>(
      `SELECT call_id,tool,kind,status,attempt,idempotency_key FROM pending_tool_calls
       WHERE owner_id=$1 AND turn_id=$2 ORDER BY call_id`,
      [ownerId, turnId],
    );
    return rows.map((row) => ({
      id: row.call_id,
      tool: row.tool,
      kind: row.kind,
      status: row.status,
      attempt: row.attempt,
      idempotencyKey: row.idempotency_key,
    }));
  }

  async function decide(
    turnId: string,
  ): Promise<Array<{ call: StoredCall; decision: CallDecision }>> {
    return (await load(turnId)).map((call) => ({ call, decision: resumeCall(call) }));
  }

  return { initialize, record, recordBlocked, setStatus, clear, load, decide };
}
