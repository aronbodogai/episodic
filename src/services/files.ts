import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { SQLiteDatabase } from 'expo-sqlite';
import { strFromU8, unzipSync } from 'fflate';
import { Platform } from 'react-native';

import { buildBackup, filterLibrary, serializeBackup, type BackupInclude } from '@/core/backup';
import { letterboxdCsv, spreadsheetCsv } from '@/core/csv';
import { addDays, toDateString } from '@/core/dates';
import { buildIcs, type CalendarItem } from '@/core/ics';
import { formatEpisodeCode } from '@/core/progress';
import { isTvTimeFile } from '@/core/tvtime';
import { upcomingEpisodes, upcomingMovies } from '@/data/cache';
import { loadLibrary } from '@/data/library';

import { appVersion } from './diagnostics';

/**
 * Exports are built on the device and handed to the share sheet: AirDrop, Files, Mail.
 * Browsers have no file share sheet, so the web build downloads the file instead.
 */

export type ExportKind = 'backup' | 'csv' | 'letterboxd' | 'ics';

const FORMATS: Record<ExportKind, { ext: string; mimeType: string; uti: string }> = {
  backup: { ext: 'json', mimeType: 'application/json', uti: 'public.json' },
  csv: { ext: 'csv', mimeType: 'text/csv', uti: 'public.comma-separated-values-text' },
  letterboxd: { ext: 'csv', mimeType: 'text/csv', uti: 'public.comma-separated-values-text' },
  ics: { ext: 'ics', mimeType: 'text/calendar', uti: 'com.apple.ical.ics' },
};

/** Upcoming episodes and releases for the next six months: the calendar export and the Plus calendar feed. */
export async function calendarItems(db: SQLiteDatabase): Promise<CalendarItem[]> {
  const today = toDateString(new Date());
  const until = addDays(today, 180);
  const episodes = await upcomingEpisodes(db, today, until);
  const movies = await upcomingMovies(db, today, until);
  return [
    ...episodes.map((e) => ({
      uid: `ep-${e.showId}-${e.season}-${e.episode}`,
      date: e.day,
      start: e.airStamp ?? undefined,
      minutes: e.runtime ?? undefined,
      title: `${e.showName} ${formatEpisodeCode(e.season, e.episode)}`,
      description: e.name ?? undefined,
    })),
    ...movies.map((m) => ({
      uid: `mv-${m.tmdbId}-${m.kind}`,
      date: m.date,
      title: `${m.name} (${m.kind === 'digital' ? 'digital release' : 'in cinemas'})`,
    })),
  ];
}

export async function buildExport(
  db: SQLiteDatabase,
  kind: ExportKind,
  include: BackupInclude,
  region: string,
): Promise<{ text: string; fileName: string }> {
  const stamp = toDateString(new Date());
  if (kind === 'ics') {
    return { text: buildIcs(await calendarItems(db), new Date()), fileName: `episodic-upcoming-${stamp}.ics` };
  }
  const library = await loadLibrary(db);
  switch (kind) {
    case 'backup': {
      const backup = buildBackup(library, { exportedAt: new Date().toISOString(), region, app: appVersion(), include });
      return { text: serializeBackup(backup), fileName: `episodic-backup-${stamp}.json` };
    }
    case 'csv':
      return { text: spreadsheetCsv(filterLibrary(library, include)), fileName: `episodic-library-${stamp}.csv` };
    case 'letterboxd':
      return { text: letterboxdCsv(library), fileName: `episodic-letterboxd-${stamp}.csv` };
  }
}

export async function shareExport(db: SQLiteDatabase, kind: ExportKind, include: BackupInclude, region: string) {
  const { text, fileName } = await buildExport(db, kind, include, region);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: FORMATS[kind].mimeType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  file.write(text);
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing isn't available on this device.");
  }
  const format = FORMATS[kind];
  await Sharing.shareAsync(file.uri, { mimeType: format.mimeType, UTI: format.uti, dialogTitle: 'Export data' });
}

export interface PickedFiles {
  /** The file's name, or how many were chosen. */
  name: string;
  files: { name: string; text: string }[];
}

function isZip(asset: DocumentPicker.DocumentPickerAsset): boolean {
  return asset.name.toLowerCase().endsWith('.zip') || (asset.mimeType ?? '').includes('zip');
}

async function webFileBytes(asset: DocumentPicker.DocumentPickerAsset): Promise<Uint8Array> {
  const buffer = asset.file ? await asset.file.arrayBuffer() : await (await fetch(asset.uri)).arrayBuffer();
  return new Uint8Array(buffer);
}

function webFileText(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  return asset.file ? asset.file.text() : fetch(asset.uri).then((res) => res.text());
}

/**
 * Opens the Files picker and reads the chosen files as text. Returns null when cancelled.
 * A zip is opened on the device for the TV Time files inside, the only zip export the importer reads,
 * so the rest of a 70-file export is never decompressed.
 */
export async function pickImportFiles(): Promise<PickedFiles | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      'application/json',
      'text/csv',
      'text/comma-separated-values',
      'text/plain',
      'public.comma-separated-values-text',
      'application/zip',
      'application/x-zip-compressed',
    ],
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const files: PickedFiles['files'] = [];
  for (const asset of result.assets) {
    // On the web expo-file-system can't open the picked blob URL, and fetching it can fail
    // ("Failed to fetch"), so read the browser File the picker hands back.
    if (isZip(asset)) {
      const bytes = Platform.OS === 'web' ? await webFileBytes(asset) : await new File(asset.uri).bytes();
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(bytes, { filter: (entry) => isTvTimeFile(entry.name) });
      } catch {
        throw new Error(`${asset.name} isn't a zip file that can be opened.`);
      }
      if (Object.keys(entries).length === 0) throw new Error(`${asset.name} isn't a TV Time data export.`);
      for (const [name, data] of Object.entries(entries)) files.push({ name, text: strFromU8(data) });
    } else {
      const text = Platform.OS === 'web' ? await webFileText(asset) : await new File(asset.uri).text();
      files.push({ name: asset.name, text });
    }
  }
  return { name: result.assets.length === 1 ? result.assets[0].name : `${result.assets.length} files`, files };
}
