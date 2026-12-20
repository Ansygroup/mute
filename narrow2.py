p = 'src/shared/failure-text.ts'
s = open(p).read()

old = '''/**
 * A chain whose providers are all cooling answers 503 with a body that names its own code. That is
 * the same fact as a rate limit - Mute is busy this minute and nothing was lost - so it reads as
 * the busy line rather than as the provider's JSON.
 */
const busyProviders =
  /(^|[^0-9])503([^0-9]|$)|service_unavailable|"code"\\s*:\\s*"cooling"|\\bcode:\\s*cooling\\b/i;'''
new = '''/**
 * A chain whose providers are all cooling answers 503 with a body that names its own code. That is
 * the same fact as a rate limit - Mute is busy this minute and nothing was lost - so it reads as
 * the busy line rather than as the provider's JSON. Any other 503 keeps its status and its reason:
 * a provider's own words are what make a failure diagnosable.
 */
const cooling = /"code"\\s*:\\s*"cooling"|\\bcode:\\s*cooling\\b/i;'''
assert old in s, 'const block missing'
s = s.replace(old, new, 1)
assert 'busyProviders.test(reason)' in s
s = s.replace('busyProviders.test(reason)', 'cooling.test(reason)', 1)
open(p, 'w').write(s)

t = 'tests/failure-text.test.ts'
s = open(t).read()
old3 = """test('a service_unavailable body reads as busy', () => {
  const reason = 'The model request failed: 503: service_unavailable';
  assert.equal(humanFailureText(reason), busyLine);
});"""
new3 = """test('a plain 503 keeps its status and reason', () => {
  const reason = 'The model request failed: 503: service_unavailable';
  assert.equal(humanFailureText(reason), reason);
});"""
assert old3 in s, 'test missing'
s = s.replace(old3, new3, 1)
open(t, 'w').write(s)
print('narrowed to cooling')
