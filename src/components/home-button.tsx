import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { Icon } from '@/components/icon';

/** The back arrow for a web page opened directly, which has no screen under it to go back to. */
export function HomeButton() {
  return (
    <Pressable
      onPress={() => router.replace('/')}
      accessibilityRole="button"
      accessibilityLabel="Back to Up next"
      // Lines up with the header's own back arrow, with a 44 wide press area.
      style={{ width: 44, height: 44, marginLeft: 4, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="arrow.left" size={24} />
    </Pressable>
  );
}
