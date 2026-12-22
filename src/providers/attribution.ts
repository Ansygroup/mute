import { getIdentityHeaders, type ClientIdentity } from '@earendil-works/pi-ai';

// Mute's own name and address, as providers see them: the name is the User-Agent, the
// OpenCode client header and the OpenRouter title; the address is the referer.
const app = { name: 'mute', url: 'https://github.com/Ansygroup/mute' };

export const nodIdentity: ClientIdentity = {
  userAgent: { custom: app.name },
  attribution: { ...app, categories: ['personal-agent'] },
};

export const nodFetch: typeof fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const identity = {
    ...getIdentityHeaders({ provider: '', baseUrl: url }, nodIdentity),
    ...(URL.parse(url)?.hostname === 'ai-gateway.vercel.sh'
      ? { 'http-referer': app.url, 'x-title': app.name }
      : {}),
  };
  for (const [name, value] of Object.entries(identity))
    if (!headers.has(name)) headers.set(name, value);
  return fetch(input, { ...init, headers });
};
