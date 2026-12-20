import { Linking, Platform } from 'react-native';

/**
 * The server's clock is the only clock that counts: every punch is recorded with the SERVER's time.
 * The app learns the server's time from every reply and warns when the phone's own clock is wrong,
 * for example when someone changed the date or time by hand.
 */
let offsetMs = 0;       // server time minus phone time
let known = false;

export function syncServerTime(serverMs: number) {
  if (Number.isFinite(serverMs) && serverMs > 0) {
    offsetMs = serverMs - Date.now();
    known = true;
  }
}

/** Current time according to the server. */
export const serverNow = () => Date.now() + offsetMs;

// The server refuses a punch when the clocks differ by more than 120 s; we warn a little earlier.
export const isPhoneClockWrong = () => known && Math.abs(offsetMs) > 90 * 1000;

export async function openDateSettings() {
  try {
    if (Platform.OS === 'android') await Linking.sendIntent('android.settings.DATE_SETTINGS');
    else await Linking.openSettings();
  } catch {
    try { await Linking.openSettings(); } catch { /* nothing else to try */ }
  }
}
