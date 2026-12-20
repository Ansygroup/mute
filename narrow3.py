p = 'src/shared/failure-text.ts'
s = open(p).read()
old = """/** A status or an alias in front of a reason is the transport talking, not Mute. */
const transportPrefix = /^[a-z0-9][a-z0-9._-]*:\\s*(?:\\d{3}:\\s*)?/i;"""
new = """/**
 * The model alias in front of a reason is the transport talking, not Mute. The status and the
 * reason stay, because they are what makes a failure diagnosable.
 */
const transportPrefix = /^[a-z0-9][a-z0-9._-]*:\\s*(?=\\d{3}\\b)/i;"""
assert old in s, 'prefix missing'
s = s.replace(old, new, 1)
open(p, 'w').write(s)

t = 'tests/failure-text.test.ts'
s = open(t).read()
old3 = """test('a reason with no advice loses the alias in front of it', () => {
  const reason = 'openai-fast: 500: the connection closed before the reply finished';
  assert.equal(humanFailureText(reason), 'the connection closed before the reply finished');
});"""
new3 = """test('a reason with no advice loses the alias in front of it', () => {
  const reason = 'openai-fast: 500: the connection closed before the reply finished';
  assert.equal(humanFailureText(reason), '500: the connection closed before the reply finished');
});"""
assert old3 in s, 'test3 missing'
s = s.replace(old3, new3, 1)
open(t, 'w').write(s)
print('alias only')
