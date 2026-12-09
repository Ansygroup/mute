const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '/tmp/pg', port: 5433, database: 'nod_test', user: 'nod' });
  await c.connect();
  for (const t of ['model_connections','app_connections','permission_rules','vault_entries','users','chats']) {
    try { const r = await c.query(`select count(*)::int n from ${t}`); console.log(t, r.rows[0].n); } catch (e) { console.log(t, 'ERR', e.message.slice(0,40)); }
  }
  try { const r = await c.query("select id, provider, model, created_at from model_connections limit 5"); console.log('models:', JSON.stringify(r.rows)); } catch (e) { console.log('models ERR', e.message.slice(0,60)); }
  await c.end();
})().catch((e) => { console.log('FATAL', e.message.slice(0,120)); process.exit(1); });
