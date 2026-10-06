import * as Application from 'expo-application';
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
  const version = Application.nativeApplicationVersion ?? 'dev';
  const build = Application.nativeBuildVersion ?? '0';
  return {
    app: `${version} (${build})`,
    os: `${Device.osName ?? Platform.OS} ${Device.osVersion ?? ''}`.trim(),
    device: Device.modelName ?? 'Unknown device',
    region,
  };
}

export function describeDiagnostics(d: Diagnostics): string {
  return `App ${d.app} · ${d.os} · ${d.device} · Region ${d.region}`;
}

export function appVersion(): string {
  return Application.nativeApplicationVersion ?? 'dev';
}
