import { router } from 'expo-router';

import type { Account } from '@/services/auth';
import { useAppState } from '@/state/app-state';

/**
 * Runs after any successful sign-in: keeps the account, closes the sign-in screens and
 * continues to onboarding on first launch, or back to where sign-in started.
 */
export function useFinishSignIn(): (account: Account) => void {
  const { settings, setAccount } = useAppState();
  return (account) => {
    setAccount(account);
    if (router.canDismiss()) {
      router.dismissAll();
      if (!settings.onboarded) router.replace('/onboarding');
    } else {
      // Signed in on the welcome screen itself, or on the web page Google returned to.
      router.replace(settings.onboarded ? '/settings' : '/onboarding');
    }
  };
}
