import { useEffect, useState } from 'react';

import type { PlexAvailability, PlexKind } from '@/core/plex';
import { lookupPlex, onPlexChange, plexConnected } from '@/services/plex';

/** Whether a title is on the person's Plex servers. Updates when Plex connects or the index refreshes. */
export function usePlex(kind: PlexKind, tmdbId: number): PlexAvailability {
  const [value, setValue] = useState<PlexAvailability>(() => lookupPlex(kind, tmdbId));
  useEffect(() => {
    const update = () => setValue(lookupPlex(kind, tmdbId));
    update();
    return onPlexChange(update);
  }, [kind, tmdbId]);
  return value;
}

/** Whether a Plex account is connected, kept current. */
export function usePlexConnected(): boolean {
  const [connected, setConnected] = useState(plexConnected);
  useEffect(() => onPlexChange(() => setConnected(plexConnected())), []);
  return connected;
}
