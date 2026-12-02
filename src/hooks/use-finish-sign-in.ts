import { router } from 'expo-router';

import { takePendingConsent, type Account } from '@/services/auth';
import { checkPlus } from '@/services/cloud-sync';
import { useAppState } from '@/state/app-state';

/**
 * Runs after any successful sign-in: keeps the account, closes the sign-in screens and
 * continues to onboarding on first launch, or back to where sign-in started.
 */
export function useFinishSignIn(): (account: Account) => void {
  const { settings, setAccount, setPlus } = useAppState();
  return (account) => {
    setAccount(account);
    // Plus starts cloud sync, which merges this device's library into the account's.
    checkPlus(account).then(setPlus, () => {});
    // Signed in to approve an app that's connecting to the account: go back to that request.
    const consent = takePendingConsent();
    if (consent) {
      if (router.canDismiss()) router.dismissAll();
      router.replace({ pathname: '/oauth/consent', params: { authorization_id: consent } });
      return;
    }
    if (router.canDismiss()) {
      router.dismissAll();
      if (!settings.onboarded) router.replace('/onboarding');
    } else {
      // Signed in on the welcome screen itself, or on the web page Google returned to.
      router.replace(settings.onboarded ? '/settings' : '/onboarding');
    }
  };
}
