import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
try{
const t=await c.query("SELECT status,count(*) n FROM turns WHERE started_at>='2026-12-09 08:00:00+02' GROUP BY status ORDER BY 2 DESC");
console.log('TURNS_BY_STATUS:',JSON.stringify(t.rows));
const l=await c.query("SELECT id,status,started_at FROM turns WHERE started_at>='2026-12-09 08:00:00+02' ORDER BY started_at DESC LIMIT 8");
for(const r of l.rows) console.log('T',r.id.slice(0,8),r.status,r.started_at.toISOString());
}catch(e){console.log('turn err',e.message)}
try{
const u=await c.query("SELECT status,count(*) n FROM model_usage WHERE created_at>='2026-12-09 08:00:00+02' GROUP BY status ORDER BY 2 DESC");
console.log('USAGE_BY_STATUS:',JSON.stringify(u.rows));
}catch(e){console.log('usage err',e.message)}
await c.end();
