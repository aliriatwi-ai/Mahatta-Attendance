import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { getItem, setItem } from './storage/secureStorage';

/**
 * Identifies THIS phone. The server links each employee account to one phone and refuses any other.
 *
 * The fingerprint combines:
 *   - the phone's own id (Android ID / iOS vendor id)  -> stays the same across app updates
 *   - the phone's brand and model                       -> a second hardware detail
 * If the phone does not give an id, a random one is created once and kept in secure storage.
 * The server stores only a hash of it.
 */
export type DeviceInfo = { id: string; model: string; os: string };

const FALLBACK_KEY = 'mahatta_install_id';
let cached: DeviceInfo | null = null;

async function platformId(): Promise<string> {
  try {
    if (Platform.OS === 'android') {
      const id = Application.getAndroidId();
      if (id) return `a:${id}`;
    } else if (Platform.OS === 'ios') {
      const id = await Application.getIosIdForVendorAsync();
      if (id) return `i:${id}`;
    }
  } catch {
    // fall through to the stored random id
  }
  let saved = await getItem(FALLBACK_KEY);
  if (!saved) {
    saved = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    await setItem(FALLBACK_KEY, saved);
  }
  return `r:${saved}`;
}

export async function getDeviceInfo(): Promise<DeviceInfo> {
  if (cached) return cached;
  const id = await platformId();
  const brand = Device.brand ?? 'unknown';
  const model = Device.modelName ?? 'unknown';
  cached = {
    id: `${id}|${brand}|${model}`,
    model: `${brand} ${model}`.trim(),
    os: `${Platform.OS} ${Device.osVersion ?? ''}`.trim(),
  };
  return cached;
}
