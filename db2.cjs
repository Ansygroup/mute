const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '/tmp/pg', port: 5433, database: 'nod_test', user: 'nod' });
  await c.connect();
  const cols = await c.query("select column_name from information_schema.columns where table_name='model_connections' order by ordinal_position");
  console.log('columns:', cols.rows.map(r=>r.column_name).join(','));
  const rows = await c.query("select * from model_connections limit 3");
  for (const r of rows.rows) {
    const masked = Object.fromEntries(Object.entries(r).map(([k,v]) => [k, /key|token|secret|password/i.test(k) ? (v ? '<set len=' + String(v).length + '>' : '<empty>') : v]));
    console.log(JSON.stringify(masked).slice(0, 400));
  }
  const tabs = await c.query("select table_name from information_schema.tables where table_schema='public' order by 1");
  console.log('tables:', tabs.rows.map(r=>r.table_name).join(','));
  await c.end();
})().catch(e => { console.log('FATAL', e.message.slice(0,120)); });
