import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, post } from '../lib/api';
import { Button, Notice } from './ui';

/**
 * The Free LLM API page: every provider the router can use, what state it is in, and the field that
 * gives it a key.
 *
 * Four states and no more, because each of the other three would lie about something:
 * - working: a key answered with content the last time it was asked;
 * - untested: a key is there and nobody has asked it anything, which is what a key from the
 *   environment looks like - the reader's next move is to press test;
 * - rejected: a key was tried and failed, and the reason it failed is shown;
 * - no key: there is nothing to try.
 *
 * A key is saved only after it answers. The server does the testing, with the same measure a turn
 * uses - did content come back - so a provider that answers 200 with reasoning and no content is a
 * refusal here, not a key that "works".
 */
type State = 'working' | 'untested' | 'rejected' | 'no key';

interface ProviderRow {
  name: string;
  model: string;
  state: State;
  note?: string;
  lastProbeReason?: string;
  lastProbeSentence?: string;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
}

const stateLabel: Record<State, string> = {
  working: 'Working',
  untested: 'Untested',
  rejected: 'Rejected',
  'no key': 'No key',
};

export function FreeLlmSettings() {
  const [rows, setRows] = useState<ProviderRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = useCallback(async () => {
    try {
      const status = await api<{ providers: ProviderRow[] }>('/api/free-tier/status');
      setRows(status.providers);
      setFailed(null);
    } catch (error) {
      setFailed(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (name: string) => {
    const key = (draft[name] ?? '').trim();
    if (!key) return;
    setBusy(name);
    try {
      const result = await post<{ state: State; reason?: string; latencyMs?: number }>(
        '/api/free-tier/keys',
        { provider: name, key },
      );
      setResults((previous) => ({
        ...previous,
        [name]:
          result.state === 'working'
            ? { ok: true, text: `The key returned content in ${result.latencyMs ?? 0} ms.` }
            : { ok: false, text: result.reason ?? 'The provider did not answer.' },
      }));
      setDraft((previous) => ({ ...previous, [name]: '' }));
      await load();
    } catch (error) {
      // Read the message before the updater: a catch binding referenced inside a setState
      // callback is what the React compiler cannot decide about, and the message does not need to
      // be read late.
      const text = errorMessage(error);
      setResults((previous) => ({ ...previous, [name]: { ok: false, text } }));
    } finally {
      setBusy(null);
    }
  };

  /*
   * Retest a key that is already stored, without asking for it again. The row shows "Testing…"
   * while the provider is being asked, because a provider that hangs otherwise looks like a button
   * that did nothing, and a failure leaves the key alone: the state becomes rejected with the
   * provider's sentence, which is a fact about today rather than a reason to throw the key away.
   */
  const retest = async (name: string) => {
    setBusy(name);
    try {
      const result = await post<{ state: State; reason?: string; latencyMs?: number }>(
        '/api/free-tier/keys/test',
        { provider: name },
      );
      setResults((previous) => ({
        ...previous,
        [name]:
          result.state === 'working'
            ? { ok: true, text: `The key returned content in ${result.latencyMs ?? 0} ms.` }
            : { ok: false, text: result.reason ?? 'The provider did not answer.' },
      }));
      await load();
    } catch (error) {
      const text = errorMessage(error);
      setResults((previous) => ({ ...previous, [name]: { ok: false, text } }));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (name: string) => {
    setBusy(name);
    try {
      await api('/api/free-tier/keys', {
        method: 'DELETE',
        body: JSON.stringify({ provider: name }),
      });
      setResults((previous) => {
        const next = { ...previous };
        delete next[name];
        return next;
      });
      await load();
    } catch (error) {
      const text = errorMessage(error);
      setResults((previous) => ({ ...previous, [name]: { ok: false, text } }));
    } finally {
      setBusy(null);
    }
  };

  if (failed) return <Notice kind="error">{failed}</Notice>;
  if (!rows) return <p className="free-llm-intro">Reading the providers…</p>;

  return (
    <div className="free-llm">
      <p className="free-llm-intro">
        Mute answers with the model it runs on this machine first. These providers are the free
        roads it falls back to when that is not enough. A key is stored on this device, sealed, and
        is only kept once the provider answers with it.
      </p>
      <ul className="free-llm-list">
        {rows.map((row) => (
          <li key={row.name} className="free-llm-row" data-state={row.state}>
            <div className="free-llm-head">
              <span className="free-llm-name">{row.name}</span>
              <span className="free-llm-state">{stateLabel[row.state]}</span>
            </div>
            <span className="free-llm-model">{row.model}</span>
            {row.state === 'rejected' && (row.lastProbeSentence || row.lastProbeReason) ? (
              <span className="free-llm-reason">
                {row.lastProbeSentence ?? row.lastProbeReason}
              </span>
            ) : null}
            {row.state === 'working' && row.lastLatencyMs !== undefined ? (
              <span className="free-llm-reason">
                Answered in {row.lastLatencyMs} ms the last time it was asked.
              </span>
            ) : null}
            <div className="free-llm-key">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={`${row.name} key`}
                placeholder={row.state === 'no key' ? 'Paste a key' : 'Replace the key'}
                value={draft[row.name] ?? ''}
                onChange={(event) =>
                  setDraft((previous) => ({ ...previous, [row.name]: event.target.value }))
                }
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={busy === row.name || !(draft[row.name] ?? '').trim()}
                onClick={() => void save(row.name)}
              >
                {busy === row.name ? 'Testing…' : 'Test and save'}
              </Button>
              {row.state !== 'no key' ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === row.name}
                    onClick={() => void retest(row.name)}
                  >
                    {busy === row.name ? 'Testing…' : 'Test'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === row.name}
                    onClick={() => void remove(row.name)}
                  >
                    Remove
                  </Button>
                </>
              ) : null}
            </div>
            {results[row.name] ? (
              <span
                className={results[row.name]!.ok ? 'free-llm-result' : 'free-llm-result failed'}
              >
                {results[row.name]!.text}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
