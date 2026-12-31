import type { GenProviderId } from '../../../shared/genAi.ts';
import { falProvider, type FalClient } from './fal.ts';
import type { GenProvider } from './provider.ts';
import { wiroProvider, type WiroClient } from './wiro.ts';

export type GenProviders = Record<GenProviderId, GenProvider>;

/** Everyone who runs models for us, by id. */
export const createProviders = (clients: { wiro: WiroClient; fal: FalClient; now?: () => number }): GenProviders => ({
  wiro: wiroProvider(clients.wiro, clients.now),
  fal: falProvider(clients.fal),
});
