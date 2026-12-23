import { getIdentityHeaders, type ClientIdentity } from '@earendil-works/pi-ai';

// What a provider is told about who is calling. The name is the product's own, and
// the URL is the repository because it is the only page of Mute's that answers
// today: nod.n8n.io is upstream's site, and mute.ansygroup.com does not resolve.
// A product page replaces this URL when one exists; the repository is not the
// intended end state.
const app = { name: 'Mute', url: 'https://github.com/Ansygroup/mute' };

export const muteIdentity: ClientIdentity = {
  userAgent: { custom: app.name },
  attribution: { ...app, categories: ['personal-agent'] },
};

export const muteFetch: typeof fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const identity = {
    ...getIdentityHeaders({ provider: '', baseUrl: url }, muteIdentity),
    ...(URL.parse(url)?.hostname === 'ai-gateway.vercel.sh'
      ? { 'http-referer': app.url, 'x-title': app.name }
      : {}),
  };
  for (const [name, value] of Object.entries(identity))
    if (!headers.has(name)) headers.set(name, value);
  return fetch(input, { ...init, headers });
};
