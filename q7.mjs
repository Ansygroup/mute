import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const t=await c.query("SELECT type,summary,left(coalesce(detail::text,''),300) d FROM turn_events WHERE turn_id=$1 AND type='tool_start' ORDER BY created_at LIMIT 8",['f8edac2c-a8f4-4dc7-8ee7-5462614b61ee']);
for(const r of t.rows) console.log('EV',r.type,'|',(r.d||'').replace(/\n/g,' '));
await c.end();
