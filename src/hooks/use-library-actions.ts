import { useSQLiteContext } from 'expo-sqlite';

import { toDateString } from '@/core/dates';
import type { MediaType } from '@/core/types';
import {
  setEpisodesWatched,
  trackTitle,
  updateTitle,
  type TitlePatch,
  type TrackInput,
} from '@/data/library';
import { refreshMovie, refreshShow } from '@/services/refresh';
import { rescheduleReminders } from '@/services/reminders';
import { useAppState } from '@/state/app-state';
import { mapLimit } from '@/tmdb/client';

/** Library changes made by the person. Each one refreshes the screens and the reminder plan. */
export function useLibraryActions() {
  const db = useSQLiteContext();
  const { libraryChanged, settings } = useAppState();

  function remindersChanged() {
    rescheduleReminders(db, settings).catch(() => {
      // Permission off or nothing to schedule; the next app launch tries again.
    });
  }

  async function refresh(input: TrackInput) {
    try {
      if (input.type === 'tv') await refreshShow(db, input.tmdbId);
      else await refreshMovie(db, input.tmdbId, settings.region);
    } catch (e) {
      // Offline: the title is tracked and its episodes load on the next refresh.
      if (__DEV__) console.warn(`Refreshing ${input.type} ${input.tmdbId} failed`, e);
    }
  }

  return {
    async track(input: TrackInput) {
      await trackTitle(db, input);
      libraryChanged();
      await refresh(input);
      libraryChanged();
      remindersChanged();
    },

    /** Adds several titles, such as a whole collection, with one refresh pass and one reminder plan. */
    async trackAll(inputs: readonly TrackInput[]) {
      for (const input of inputs) await trackTitle(db, input);
      libraryChanged();
      await mapLimit(inputs, 4, refresh);
      libraryChanged();
      remindersChanged();
    },

    async update(type: MediaType, tmdbId: number, patch: TitlePatch) {
      await updateTitle(db, type, tmdbId, patch);
      libraryChanged();
      remindersChanged();
    },

    async remove(type: MediaType, tmdbId: number) {
      await updateTitle(db, type, tmdbId, { deleted: true });
      libraryChanged();
      remindersChanged();
    },

    async setWatched(showId: number, episodes: readonly { season: number; episode: number }[], watched: boolean) {
      await setEpisodesWatched(db, showId, episodes, watched);
      libraryChanged();
    },

    async setMovieWatched(tmdbId: number, watched: boolean) {
      await updateTitle(db, 'movie', tmdbId, {
        state: watched ? 'completed' : 'planned',
        watchedAt: watched ? toDateString(new Date()) : null,
      });
      libraryChanged();
      remindersChanged();
    },
  };
}
