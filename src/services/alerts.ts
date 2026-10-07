import { cloudClient, type Account } from './auth';

/**
 * Plus alerts: new seasons and endings of tracked shows. The push server (worker/src/alerts.ts)
 * checks shows on TMDB and sends them to the browsers linked to the account (linkAlerts in
 * reminders.web.ts). These are the person's choices, kept with the account.
 */

export interface AlertSettings {
  newSeasons: boolean;
  endings: boolean;
}

/** Without a saved choice, both are on. */
const DEFAULTS: AlertSettings = { newSeasons: true, endings: true };

export async function loadAlertSettings(): Promise<AlertSettings> {
  const { data, error } = await cloudClient().from('alert_settings').select('new_seasons,endings').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { newSeasons: data.new_seasons, endings: data.endings } : DEFAULTS;
}

export async function saveAlertSettings(account: Account, settings: AlertSettings): Promise<void> {
  const { error } = await cloudClient()
    .from('alert_settings')
    .upsert({ user_id: account.userId, new_seasons: settings.newSeasons, endings: settings.endings, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}
