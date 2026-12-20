import { API_BASE_URL } from '../../constants/mockConfig';
import { getDeviceInfo } from '../device';
import { checkInternet } from '../network';
import { syncServerTime } from '../clock';
import { getSessionToken, notifyTokenRenewed, notifyUnauthorized, setSessionToken } from './session';

/**
 * Why a request failed, so the screens can say the right thing:
 *   offline  - the phone has no internet                  -> "connect to Wi-Fi or mobile data" + Try again
 *   server   - internet works but the server did not answer -> "try again in a minute" + Try again
 *   timeout  - the server was too slow                     -> check before trying again (a punch may have gone through)
 *   http     - the server answered with an error           -> show its message
 */
export type ApiErrorKind = 'offline' | 'server' | 'timeout' | 'http';

function apiError(message: string, kind: ApiErrorKind, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), { kind, ...extra });
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  if (!API_BASE_URL) {
    throw apiError('EXPO_PUBLIC_API_BASE_URL is not set. Check your .env file.', 'http');
  }

  const { auth = true, headers, ...rest } = options;
  const token = getSessionToken();
  const device = await getDeviceInfo();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Device-Id': encodeURIComponent(device.id), // the server checks this phone is the one linked to the account
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers || {}),
      },
    });
  } catch {
    const timedOut = controller.signal.aborted;
    clearTimeout(timer);
    if (!(await checkInternet())) {
      throw apiError('No internet connection. Connect to Wi-Fi or mobile data, then tap Try again.', 'offline');
    }
    if (timedOut) {
      throw apiError('The server took too long to answer. If you were punching, check today\'s card before trying again.', 'timeout');
    }
    throw apiError('The attendance server is not responding right now, although your internet works. Please try again in a minute. If it keeps happening, contact IT.', 'server');
  } finally {
    clearTimeout(timer);
  }

  // Learn the server's time (the only clock that counts).
  const serverTime = response.headers.get('x-server-time');
  if (serverTime) syncServerTime(Number(serverTime));

  // Every authenticated answer carries a renewed token: the inactivity window slides forward.
  const renewed = response.headers.get('x-renewed-token');
  if (renewed && auth) {
    setSessionToken(renewed);
    notifyTokenRenewed();
  }

  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }

  if (!response.ok) {
    // A session that ended, or a phone that is not the linked one: log out and say why.
    // (A 401 from the login call itself just means a wrong password, so it does not log anyone out.)
    const endsSession = auth && !!token && (response.status === 401 || (response.status === 403 && body?.code === 'DEVICE_MISMATCH'));
    if (endsSession) notifyUnauthorized(body?.message);
    throw apiError(body?.message || `Request failed (${response.status}).`, 'http', {
      status: response.status,
      code: body?.code,
      loggedOut: endsSession,
    });
  }

  return body as T;
}
