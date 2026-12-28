import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { AssetInfo } from '@lines/shared';
import { assetOf as appAssetOf, library as appLibrary, useGenStore as appStore } from '../../web/src/lib/gen';

export * from '../../web/src/lib/gen';

// The Gen AI store is one for the whole canvas too (see ./store). `GenOverrides` lays fields over
// it for its children only, so that an island can have a library of its own.

type State = ReturnType<typeof appStore.getState>;
type Library = typeof appLibrary;

interface Scope {
  fields: Partial<State>;
  read: (state: State) => State;
}
const Overrides = createContext<Scope | null>(null);

function scopeOf(fields: Partial<State>): Scope {
  let from: State | null = null;
  let patched: State;
  return {
    fields,
    read: (state) => {
      if (state !== from) {
        from = state;
        patched = { ...state, ...fields };
      }
      return patched;
    },
  };
}

export function GenOverrides({ value, children }: { value: Partial<State>; children?: ReactNode }) {
  const outer = useContext(Overrides);
  const scope = useMemo(() => scopeOf({ ...outer?.fields, ...value }), [outer, value]);
  return <Overrides.Provider value={scope}>{children}</Overrides.Provider>;
}

const whole = (state: State) => state;
function useScopedStore<T>(selector: (state: State) => T = whole as (state: State) => T): T {
  const scope = useContext(Overrides);
  return appStore(scope ? (state) => selector(scope.read(state)) : selector);
}
export const useGenStore = Object.assign(useScopedStore, appStore) as typeof appStore;
export const useAsset = (id: string | null | undefined): AssetInfo | undefined =>
  useGenStore((s) => (id ? (s.assets.find((a) => a.id === id) ?? s.files[id]) : undefined));

/** What the island being used does with its own library: the app's actions would change everyone's, and ask a server. */
export interface GenHost {
  assets: () => readonly AssetInfo[];
  library: Partial<Library>;
}
let host: GenHost | null = null;
export const genHost = {
  now: () => host,
  set: (next: GenHost | null) => {
    host = next;
  },
};
const nothing = async () => {};
export const library = new Proxy(appLibrary, {
  get: (app, key) => (host ? ((host.library as Record<PropertyKey, unknown>)[key] ?? nothing) : Reflect.get(app, key)),
});
export const assetOf = (id: string): AssetInfo | undefined => host?.assets().find((a) => a.id === id) ?? appAssetOf(id);
