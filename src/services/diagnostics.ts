import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

/** What a bug report can include. The feedback form shows this text before sending. */
export interface Diagnostics {
  app: string;
  os: string;
  device: string;
  region: string;
}

export function collectDiagnostics(region: string): Diagnostics {
  const build = Application.nativeBuildVersion ?? (Platform.OS === 'web' ? 'web' : '0');
  return {
    app: `${appVersion()} (${build})`,
    os: `${Device.osName ?? Platform.OS} ${Device.osVersion ?? ''}`.trim(),
    device: Device.modelName ?? 'Unknown device',
    region,
  };
}

export function describeDiagnostics(d: Diagnostics): string {
  return `App ${d.app} · ${d.os} · ${d.device} · Region ${d.region}`;
}

export function appVersion(): string {
  // The web app has no native version, so it uses the one in app.json.
  return Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'dev';
}
