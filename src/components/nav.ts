import { router, type Href } from 'expo-router';

/** Goes back, or to `fallback` when the screen was opened directly (a link or a web URL). */
export function goBack(fallback: Href): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
