import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const r=await c.query("SELECT status,started_at,finished_at FROM turns WHERE id=$1",['2a2563d4-7046-4b68-a36d-6b5fccae6bd7']);
console.log('TURN',JSON.stringify(r.rows));
const u=await c.query("SELECT created_at,details->>'operation' op,details->>'status' st,details->>'requestCharacters' chars FROM model_usage WHERE turn_id=$1 ORDER BY created_at",['2a2563d4-7046-4b68-a36d-6b5fccae6bd7']);
for(const row of u.rows) console.log('CALL',row.created_at.toISOString(),row.op,row.st,'chars=',row.chars);
await c.end();
