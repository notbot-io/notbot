import { z } from 'zod';

export const composioToolkits = [
  'gmail',
  'googlecalendar',
  'googledrive',
  'googlesheets',
  'googledocs',
  'slack',
  'outlook',
];

export const composioReconnectableServices = [
  'gmail',
  'googlecalendar',
  'googledrive',
  'googledocs',
  'googlesheets',
  'outlook',
  'sentry',
];

export const composioEmailIdentity = (accountId: string, email: string | null) =>
  email && z.email().safeParse(email).success ? email.trim().toLowerCase() : accountId;

export function parseComposioProxyOrigin(url?: string) {
  if (!url?.trim())
    throw new Error('Set NOTBOT_COMPOSIO_PROXY_URL to use a hosted connection service.');
  const endpoint = new URL(url);
  if (
    (endpoint.protocol !== 'https:' &&
      !(
        endpoint.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      )) ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.username ||
    endpoint.password
  )
    throw new Error('The integration proxy address must be an HTTPS origin or local test server.');
  return endpoint.origin;
}
