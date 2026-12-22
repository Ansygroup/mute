// The old nod:// scheme is still registered for one release, so a bookmark or a
// link in an older release note opens the page it names rather than the app's
// last page. Both spellings are accepted until the old one is removed.
const schemes = ['mute://open', 'nod://open'];

export function appOpenPath(value, pages) {
  if (typeof value !== 'string') return null;
  const prefix = schemes.find((scheme) => value.startsWith(scheme));
  if (!prefix) return null;
  const path = value.slice(prefix.length);
  return value === `${prefix}${path}` &&
    (Object.hasOwn(pages, path) ||
      /^\/prepared\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(path))
    ? path
    : null;
}
