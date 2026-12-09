import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const t=await c.query("SELECT status FROM turns WHERE id=$1",['299ed296-f4ea-416c-9368-11d999cc897f']);
console.log('TURN',JSON.stringify(t.rows));
const u=await c.query("SELECT details->>'operation' op,details->>'status' st,details->>'requestCharacters' chars FROM model_usage WHERE turn_id=$1 ORDER BY created_at",['299ed296-f4ea-416c-9368-11d999cc897f']);
for(const r of u.rows) console.log('CALL',r.op,r.st,'chars=',r.chars);
await c.end();
