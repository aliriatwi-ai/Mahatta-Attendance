import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';
import { IS_MOCK_API } from '../constants/mockConfig';

export type PunchLocation = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  mocked: boolean;
  timestamp: number;
};

export type LocationStatus = 'ready' | 'services_off' | 'denied' | 'blocked';

// An Error that also tells the screen whether to offer an "Open settings" button.
function fail(message: string, openSettings = false): Error {
  return Object.assign(new Error(message), { openSettings });
}

export async function openPhoneSettings() {
  try {
    await Linking.openSettings();
  } catch {
    // nothing else we can do
  }
}

/** Looks only (no prompts): is location permission granted and the phone's location switch on? */
export async function getLocationStatus(): Promise<LocationStatus> {
  if (IS_MOCK_API) return 'ready';
  const perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? 'denied' : 'blocked';
  return (await Location.hasServicesEnabledAsync()) ? 'ready' : 'services_off';
}

/**
 * Prompts the person as needed:
 *  1. asks for location permission (system dialog),
 *  2. asks to switch the phone's location on (Android shows a system "Turn on location" dialog).
 * Throws a friendly error if they still cannot punch.
 */
export async function ensureLocationReady(onStatus?: (message: string) => void): Promise<void> {
  if (IS_MOCK_API) return;

  onStatus?.('Checking your location settings...');
  let perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) {
    onStatus?.('Waiting for your permission to use location...');
    perm = await Location.requestForegroundPermissionsAsync();
  }
  if (!perm.granted) {
    throw fail(
      perm.canAskAgain
        ? 'Location permission is needed to punch. Please tap Allow when asked.'
        : 'Location permission is blocked. Open Settings and allow location for this app.',
      !perm.canAskAgain,
    );
  }

  if (!(await Location.hasServicesEnabledAsync())) {
    if (Platform.OS === 'android') {
      onStatus?.('Turning on location...');
      try {
        await Location.enableNetworkProviderAsync(); // system dialog: "Turn on location"
      } catch {
        // person said no
      }
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      throw fail('Location is turned off. Turn it on in your phone settings to punch.', true);
    }
  }
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });

/** The phone's current position, sent to the server with every punch. The server decides if it is close enough. */
export async function getPunchLocation(onStatus?: (message: string) => void): Promise<PunchLocation> {
  await ensureLocationReady(onStatus);
  onStatus?.('Retrieving your location... please wait.');
  try {
    const pos = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      20000,
    );
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? null,
      mocked: pos.mocked === true, // Android reports fake-GPS apps here
      timestamp: pos.timestamp,
    };
  } catch {
    throw fail('Could not get your location. Move to an open area, make sure GPS is on, and try again.');
  }
}
