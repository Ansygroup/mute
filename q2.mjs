import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const r=await c.query("SELECT status,started_at,finished_at FROM turns WHERE id=$1",['3a4aeb58-8767-4863-9e02-80ce7e0ce2ec']);
console.log(JSON.stringify(r.rows));
const u=await c.query("SELECT count(*) n FROM model_usage WHERE turn_id=$1",['3a4aeb58-8767-4863-9e02-80ce7e0ce2ec']);
console.log('usage rows',JSON.stringify(u.rows));
await c.end();
