import { showMenu } from '@/components/menu';

/** Asks before an action and resolves true if the person goes ahead. */
export function confirmAction(title: string, message: string, action: string, destructive = false): Promise<boolean> {
  return new Promise((resolve) => {
    showMenu(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: action, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      () => resolve(false),
    );
  });
}
