import { useWindowDimensions } from 'react-native';

import { WideLayoutFrom } from '@/constants/theme';

/** Whether the window has room for the two-column title page. */
export function useWideLayout(): boolean {
  return useWindowDimensions().width >= WideLayoutFrom;
}
