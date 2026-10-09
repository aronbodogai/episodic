import { useState } from 'react';

import { useAppState } from '@/state/app-state';

/**
 * For the sign-in screens: true when someone who is already signed in opens one, for example by
 * typing /auth into the address bar. Only the account at the time the screen opened counts, so a
 * sign-in on the screen itself still finishes through useFinishSignIn.
 */
export function useAlreadySignedIn(): boolean {
  const { account } = useAppState();
  const [signedIn] = useState(account !== null);
  return signedIn;
}
