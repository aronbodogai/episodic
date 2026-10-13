import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { RefObject } from 'react';
import { Platform, Share, type View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

/**
 * Shares a rendered card as a PNG: the share sheet on iOS and Android, a download in the browser.
 * If the picture can't be made, the text goes out instead.
 */
export async function shareCard(view: RefObject<View | null>, fileName: string, fallbackText: string): Promise<void> {
  try {
    if (!view.current) throw new Error('Nothing to capture.');
    if (Platform.OS === 'web') {
      const dataUri = await captureRef(view, { format: 'png', quality: 1, result: 'data-uri' });
      const link = document.createElement('a');
      link.href = dataUri;
      link.download = fileName;
      link.click();
      return;
    }
    const tmp = await captureRef(view, { format: 'png', quality: 1, result: 'tmpfile' });
    const file = new File(Paths.cache, fileName);
    file.create({ overwrite: true });
    new File(tmp).copy(file);
    if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this device.");
    await Sharing.shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share your Time Machine' });
  } catch (e) {
    if (__DEV__) console.warn('Sharing the card as a picture failed', e);
    await Share.share({ message: fallbackText });
  }
}
