import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const t=await c.query("SELECT type,summary,left(coalesce(detail::text,''),180) d,created_at FROM turn_events WHERE turn_id=$1 ORDER BY created_at",['2a2563d4-7046-4b68-a36d-6b5fccae6bd7']);
for(const r of t.rows) console.log('EV',r.created_at.toISOString().slice(11,19),r.type,'|',(r.summary||'').slice(0,90),'|',(r.d||'').replace(/\n/g,' ').slice(0,100));
await c.end();
