import 'dotenv/config';
import { isAbsolute, resolve } from 'node:path';
import type { Configuration } from '../shared/contracts.ts';
import { z } from 'zod';
import { serverNetwork } from './network.ts';

if (process.env.NOTBOT_AUTH_TOKEN === '') delete process.env.NOTBOT_AUTH_TOKEN;
export const { port, host, publicOrigin, authToken, accessOrigin } = serverNetwork(process.env);
export const desktopMode = process.env.NOTBOT_DESKTOP === 'true';
export const ownerId = desktopMode
  ? z.uuid().parse(process.env.NOTBOT_DESKTOP_OWNER_ID).toLowerCase()
  : 'local-development';
export const dataRoot = resolve(process.env.NOTBOT_DATA_ROOT || '.local');
export const databaseUrl = process.env.DATABASE_URL || undefined;
export const webRoot = resolve(process.env.NOTBOT_WEB_ROOT || 'dist/web');
function customDomainValue() {
  const raw = process.env.NOTBOT_CUSTOM_DOMAIN?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('NOTBOT_CUSTOM_DOMAIN must be an HTTP or HTTPS origin.');
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('NOTBOT_CUSTOM_DOMAIN must be an HTTP or HTTPS origin.');
  return url.origin;
}
export const customDomain = customDomainValue();
export const desktopAccess = desktopMode
  ? { token: process.env.NOTBOT_DESKTOP_AUTH_TOKEN || '' }
  : undefined;
if (
  desktopAccess &&
  (host !== '127.0.0.1' ||
    publicOrigin !== `http://127.0.0.1:${port}` ||
    !/^[A-Za-z0-9_-]{43,}$/.test(desktopAccess.token) ||
    !isAbsolute(process.env.NOTBOT_DATA_ROOT || '') ||
    (process.env.NOTBOT_WEB_ROOT !== undefined && !isAbsolute(process.env.NOTBOT_WEB_ROOT)))
)
  throw new Error('Desktop runtime configuration is incomplete.');
const runtimeEnvironment = process.env.NOTBOT_ENVIRONMENT || 'development';
export const developmentMode =
  runtimeEnvironment === 'development' && process.env.NODE_ENV === 'development';
export function configuration(overrides: Partial<Configuration> = {}): Configuration {
  return {
    provider: 'unconfigured',
    model: 'Unconfigured',
    llmReady: false,
    modelReconnect: false,
    integrationsReady: false,
    conversationResetEnabled:
      runtimeEnvironment === 'development' && process.env.NODE_ENV !== 'production',
    ...overrides,
  };
}
