import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useStore as appStore } from '../../web/src/store';

export * from '../../web/src/store';

// The app's zustand store is one module-wide singleton, so every island on the
// canvas reads the same state — fine for sessions (each story names its own id),
// wrong for page-wide facts like `connectionStatus`: a "Disconnected" banner
// story would knock every other component on the canvas offline too.
//
// This keeps the real store and lets a subtree read a patched copy of it
// instead. `StoreOverrides` (applied from `parameters.store` in kubi.config)
// layers fields over the live state for its children only; outside one,
// `useStore` is the app's hook unchanged. Writes always go to the real store.

type State = ReturnType<typeof appStore.getState>;

interface Scope {
  fields: Partial<State>;
  /** The live state with `fields` over it. */
  read: (state: State) => State;
}

const Overrides = createContext<Scope | null>(null);

// One copy per state, shared by every hook under the overrides. A selector meets
// the same object until a write, so a `useShallow` one settles, and a write
// renders only what picked something it changed: a canvas full of whole-app
// islands would otherwise render all of them for every tap on one.
function scopeOf(fields: Partial<State>): Scope {
  let from: State | null = null;
  let patched: State;
  const read = (state: State) => {
    if (state !== from) {
      from = state;
      patched = { ...state, ...fields };
    }
    return patched;
  };
  return { fields, read };
}

/** `null` lifts every override further out: the subtree reads the app's store as it is. */
export function StoreOverrides({ value, children }: { value: Partial<State> | null; children?: ReactNode }) {
  const outer = useContext(Overrides);
  const scope = useMemo(() => value && scopeOf({ ...outer?.fields, ...value }), [outer, value]);
  return <Overrides.Provider value={scope}>{children}</Overrides.Provider>;
}

const whole = (state: State) => state;

function useScopedStore<T>(selector: (state: State) => T = whole as (state: State) => T): T {
  const scope = useContext(Overrides);
  return appStore(scope ? (state) => selector(scope.read(state)) : selector);
}

export const useStore = Object.assign(useScopedStore, appStore) as typeof appStore;
