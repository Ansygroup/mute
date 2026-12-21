import re

p = 'src/web/pages/chat.tsx'
s = open(p).read()

old_block = """  const [freeBusy, setFreeBusy] = useState(false);
  const [freeError, setFreeError] = useState('');
  async function useFreeEndpoint() {
    setFreeBusy(true);
    setFreeError('');
    try {
      await sessionStore.update({ freeTier: true });
      await refresh();
    } catch (error) {
      setFreeError(errorMessage(error));
    } finally {
      setFreeBusy(false);
    }
  }
"""
assert s.count(old_block) == 1, 'handler block'
s = s.replace(old_block, '')

pat = re.compile(r'      <div className="model-setup-actions">.*?\n      \)\}\n', re.S)
new = """      <div className="model-setup-actions">
        <Button asChild>
          <a href="/settings/models">{freeEndpointAction}</a>
        </Button>
      </div>
"""
s, n = pat.subn(new, s, count=1)
assert n == 1, 'actions block'
open(p, 'w').write(s)
print('patched chat.tsx')
