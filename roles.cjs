const { Client } = require('pg');
(async () => {
  for (const u of ['postgres','nod','mute','root']) {
    try { const c = new Client({ host: '/tmp/pg', port: 5433, database: 'postgres', user: u });
      await c.connect(); const r = await c.query('select rolname from pg_roles where rolcanlogin'); console.log('connected as', u, '->', r.rows.map(x=>x.rolname).join(',')); await c.end(); return; }
    catch (e) { console.log(u, 'fail:', e.message.slice(0,40)); }
  }
})();
