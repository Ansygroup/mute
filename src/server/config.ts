import './env.ts';
import { isAbsolute, resolve } from 'node:path';
import type { Configuration } from '../shared/contracts.ts';
import { z } from 'zod';
import { serverNetwork } from './network.ts';

export const { port, host, publicOrigin, authToken, accessOrigin } = serverNetwork(process.env);
export const desktopMode = process.env.MUTE_DESKTOP === 'true';
export const ownerId = desktopMode
  ? z.uuid().parse(process.env.MUTE_DESKTOP_OWNER_ID).toLowerCase()
  : 'local-development';
export const dataRoot = resolve(process.env.MUTE_DATA_ROOT || '.local');
/*
 * The root this install used before the app was renamed. The desktop sets it when it knows one: a
 * profile moved into place still holds rows naming files under the old path, and a reader that
 * only knows the new root cannot open them.
 */
export const previousDataRoot = process.env.MUTE_PREVIOUS_DATA_ROOT
  ? resolve(process.env.MUTE_PREVIOUS_DATA_ROOT)
  : undefined;
export const databaseUrl = process.env.DATABASE_URL || undefined;
export const webRoot = resolve(process.env.MUTE_WEB_ROOT || 'dist/web');
export const desktopAccess = desktopMode
  ? { token: process.env.MUTE_DESKTOP_AUTH_TOKEN || '' }
  : undefined;
if (
  desktopAccess &&
  (host !== '127.0.0.1' ||
    publicOrigin !== `http://127.0.0.1:${port}` ||
    !/^[A-Za-z0-9_-]{43,}$/.test(desktopAccess.token) ||
    !isAbsolute(process.env.MUTE_DATA_ROOT || '') ||
    (process.env.MUTE_WEB_ROOT !== undefined && !isAbsolute(process.env.MUTE_WEB_ROOT)))
)
  throw new Error('Desktop runtime configuration is incomplete.');
const runtimeEnvironment = process.env.MUTE_ENVIRONMENT || 'development';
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
