const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '/tmp/pg', port: 5433, database: 'nod_test', user: 'nod' });
  await c.connect();
  const tabs = ['threads','messages','turns','turn_events','tasks','schedules','schedule_runs','tool_usage','model_usage','proactive_issues','vault_entries','app_connections','permission_rules','channel_settings','preferences','account_settings'];
  for (const t of tabs) { const r = await c.query(`select count(*)::int n from ${t}`); console.log(t.padEnd(20), r.rows[0].n); }
  const m = await c.query("select count(*)::int n, max(created_at) last from messages"); console.log('messages last:', m.rows[0].last);
  const u = await c.query("select count(*)::int n, max(created_at) last from model_usage"); console.log('model_usage last:', u.rows[0].last);
  await c.end();
})().catch(e => console.log('FATAL', e.message.slice(0,150)));
