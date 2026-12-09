import pg from 'pg';
const c=new pg.Client({connectionString:'postgresql://nod@/nod_test?host=/tmp/pg&port=5433'});
await c.connect();
const cols=await c.query("SELECT column_name FROM information_schema.columns WHERE table_name='turn_events' ORDER BY ordinal_position");
console.log('turn_events cols:',cols.rows.map(r=>r.column_name).join(','));
const t=await c.query("SELECT id,type,name,status,left(coalesce(output::text,''),160) out FROM turn_events WHERE turn_id=$1 AND type IN ('tool_end','tool_start') ORDER BY id",['2a2563d4-7046-4b68-a36d-6b5fccae6bd7']).catch(e=>({rows:[{id:'err',type:e.message}]}));
for(const r of t.rows) console.log('EV',r.type,r.name,r.status,'|',(r.out||'').replace(/\n/g,' '));
await c.end();
