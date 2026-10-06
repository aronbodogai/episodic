import type { ReactNode } from 'react';

/** On iPhone the app is the only one using its database, so there's nothing to coordinate. See database-gate.web.tsx. */
export function DatabaseGate({ children }: { children: ReactNode }) {
  return children;
}
