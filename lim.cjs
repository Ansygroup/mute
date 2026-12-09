const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '/tmp/pg', port: 5433, database: 'nod_test', user: 'nod' });
  await c.connect();
  for (const q of [
    "select * from spending_limits",
    "select count(*) n, sum(cost_usd)::numeric(10,6) cost from model_usage where created_at > now() - interval '1 day'",
    "select count(*) n from turns where status='running'",
    "select status, count(*) from turns group by status",
  ]) { try { const r = await c.query(q); console.log(q.slice(0,50), '->', JSON.stringify(r.rows).slice(0,300)); } catch (e) { console.log(q.slice(0,40), 'ERR', e.message.slice(0,60)); } }
  await c.end();
})().catch(e=>console.log('FATAL', e.message.slice(0,100)));
