const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '/tmp/pg', port: 5433, database: 'nod_test', user: 'nod' });
  await c.connect();
  const tools = await c.query("select tool, count(*)::int n from tool_usage group by tool order by n desc limit 15").catch(async () => c.query("select * from tool_usage limit 1"));
  console.log('tools:', JSON.stringify(tools.rows).slice(0, 500));
  const cols = await c.query("select column_name from information_schema.columns where table_name='tool_usage' order by ordinal_position");
  console.log('tool_usage cols:', cols.rows.map(r=>r.column_name).join(','));
  const tcols = await c.query("select column_name from information_schema.columns where table_name='turns' order by ordinal_position");
  console.log('turns cols:', tcols.rows.map(r=>r.column_name).join(','));
  const st = await c.query("select status, count(*)::int n from turns group by status order by n desc").catch(e => console.log('status err'));
  console.log('turn statuses:', JSON.stringify(st.rows));
  const last = await c.query("select role, left(content, 90) c, created_at from messages order by created_at desc limit 6").catch(e => console.log('msg err', e.message.slice(0,60)));
  console.log('last messages:', JSON.stringify(last.rows));
  await c.end();
})().catch(e => console.log('FATAL', e.message.slice(0,150)));
