p = 'scripts/lib/browser-driver.mjs'
s = open(p).read()

# 1. add the option
old = """  launchDeadlineMs = 20_000,
  launchAttempts = 3,
}) {"""
new = """  launchDeadlineMs = 20_000,
  launchAttempts = 3,
  // A packaged app is already running and owns the page, so there is nothing to launch: attach to
  // The debugging port it opened and drive the page it shows. Chrome is never started or killed.
  attachTo = undefined,
}) {"""
assert old in s
s = s.replace(old, new, 1)

# 2. skip the launch when attaching
old2 = """  const failures = [];
  const attemptsStartedAt = Date.now();
  let launched;"""
new2 = """  const failures = [];
  const attemptsStartedAt = Date.now();
  let launched = attachTo ? { ok: true, chrome: undefined, profile: undefined, port: attachTo, browserPath: undefined } : undefined;"""
assert old2 in s
s = s.replace(old2, new2, 1)

old3 = """  for (let attempt = 1; attempt <= launchAttempts && !launched; attempt++) {"""
new3 = """  for (let attempt = 1; attempt <= launchAttempts && !launched; attempt++) {"""
s = s.replace(old3, new3, 1)

# 3. attach to the page the app shows instead of creating one
old4 = """  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });"""
new4 = """  let targetId;
  if (attachTo) {
    const { targetInfos = [] } = await cdp.send('Target.getTargets', {});
    const page = targetInfos.find(
      (target) => target.type === 'page' && !String(target.url).startsWith('devtools://'),
    );
    if (!page)
      throw new Error(
        `the app opened no page to drive: ${targetInfos.map((target) => `${target.type} ${target.url}`).join(', ') || 'no targets'}`,
      );
    targetId = page.targetId;
  } else {
    ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }));
  }
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });"""
assert old4 in s
s = s.replace(old4, new4, 1)

# 4. closing must not touch a browser we did not start
old5 = """    close() {
      cdp.close();
      chrome.kill('SIGKILL');
      removeProfile(profile);
    },"""
new5 = """    close() {
      cdp.close();
      if (!attachTo) {
        chrome.kill('SIGKILL');
        removeProfile(profile);
      }
    },"""
assert old5 in s
s = s.replace(old5, new5, 1)
open(p, 'w').write(s)
print('attach path added')
