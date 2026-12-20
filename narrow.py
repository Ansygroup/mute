p = 'src/shared/failure-text.ts'
s = open(p).read()
old = """/**
 * A chain whose providers are all cooling answers 503 with a body that names its own code. That is
 * the same fact as a rate limit - Mute is busy this minute and nothing was lost - so it reads as
 * the busy line rather than as the provider's JSON.
 */
const busyProviders =
  /(^|[^0-9])503([^0-9]|$)|service_unavailable|"code"\\s*:\\s*"cooling"|\\bcode:\\s*cooling\\b/i;"""
new = """/**
 * A chain whose providers are all cooling answers 503 with a body that names its own code. That is
 * the same fact as a rate limit - Mute is busy this minute and nothing was lost - so it reads as
 * the busy line rather than as the provider's JSON. Any other 503 keeps its status and reason:
 * a provider's own words are what makes a failure diagnosable.
 */
const cooling = /"code"\\s*:\\s*"cooling"|\\bcode:\\s*cooling\\b/i;"""
assert old in s, 'pattern missing'
s = s.replace(old, new, 1)
old2 = "  if (!advised && (rateLimited.test(reason) || busyProviders.test(reason)) && !usageCap.test(reason))"
new2 = "  if (!advised && (rateLimited.test(reason) || cooling.test(reason)) && !usageCap.test(reason))"
assert old2 in s, 'branch missing'
s = s.replace(old2, new2, 1)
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
