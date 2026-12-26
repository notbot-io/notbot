import { getIdentityHeaders, type ClientIdentity } from '@earendil-works/pi-ai';

const app = { name: 'notbot', url: 'https://github.com/notbot-io/notbot' };

export const notbotIdentity: ClientIdentity = {
  userAgent: { custom: app.name },
  attribution: { ...app, categories: ['personal-agent'] },
};

export const notbotFetch: typeof fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const identity = {
    ...getIdentityHeaders({ provider: '', baseUrl: url }, notbotIdentity),
    ...(URL.parse(url)?.hostname === 'ai-gateway.vercel.sh'
      ? { 'http-referer': app.url, 'x-title': app.name }
      : {}),
  };
  for (const [name, value] of Object.entries(identity))
    if (!headers.has(name)) headers.set(name, value);
  return fetch(input, { ...init, headers });
};
