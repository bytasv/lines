import { createContext, useContext, type ReactNode } from 'react';
import { useIsCoarse as appIsCoarse, useIsPhone as appIsPhone } from '../../web/src/lib/layout';
import { revealActions } from '../../web/src/lib/pointer';

export * from '../../web/src/lib/layout';

// Every island shares the editor's window, so the app's width query answers for
// the Design pane, not for the island. Inside <PhoneLayout> components take their
// phone branch whatever the pane's width; outside it nothing changes.
const Phone = createContext(false);

export function PhoneLayout({ children }: { children?: ReactNode }) {
  return <Phone.Provider value={true}>{children}</Phone.Provider>;
}

export function useIsPhone(): boolean {
  const pane = appIsPhone();
  return useContext(Phone) || pane;
}

export function useIsCoarse(): boolean {
  const pane = appIsCoarse();
  return useContext(Phone) || pane;
}

export function useReveal(hovered: boolean): boolean {
  return revealActions(hovered, useIsCoarse());
}
