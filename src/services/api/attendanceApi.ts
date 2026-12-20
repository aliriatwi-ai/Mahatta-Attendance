import { AttendanceRecord, AttendanceStatus } from '../../types';
import { mockHistory } from './mockData';
import { todayKey } from '../../utils/dateUtils';
import { apiRequest } from './client';
import { IS_MOCK_API } from '../../constants/mockConfig';
import { getPunchLocation } from '../location';

/* ------------------------------------------------------------------
   Real mode: the server reads/writes BioTime. The app only asks:
     GET  /attendance/today     -> today's record
     GET  /attendance/history   -> last 30 days
     POST /attendance/punch     -> { state: '0' | '1' } returns the updated record
   The server knows who is asking from the login token, so no employee code is sent.
   ------------------------------------------------------------------ */

/* ---------- Mock mode (EXPO_PUBLIC_USE_MOCK_API=true): everything stays on the phone ---------- */
const pad = (n: number) => String(n).padStart(2, '0');
const nowIso = () => {
  const d = new Date();
  return `${todayKey()}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

let mockRecords: AttendanceRecord[] = [...mockHistory];

function mockToday(): AttendanceRecord {
  let record = mockRecords.find((item) => item.date === todayKey());
  if (!record) {
    record = { id: todayKey(), date: todayKey(), punchIn: null, punchOut: null, status: 'NOT_STARTED' };
    mockRecords.unshift(record);
  }
  return record;
}

/* ---------- Public API used by the screens ---------- */
export async function getToday(): Promise<AttendanceRecord> {
  if (IS_MOCK_API) return mockToday();
  return apiRequest<AttendanceRecord>('/attendance/today');
}

/** History for the last `days` days (today counts as day 1): 7 = one week, 14 = two weeks, 30 = one month... */
export async function getHistory(days = 7): Promise<AttendanceRecord[]> {
  if (IS_MOCK_API) {
    const from = new Date();
    from.setDate(from.getDate() - (days - 1));
    const fromKey = `${from.getFullYear()}-${pad(from.getMonth() + 1)}-${pad(from.getDate())}`;
    return mockRecords
      .filter((item) => item.date >= fromKey && item.status !== 'NOT_STARTED')
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  return apiRequest<AttendanceRecord[]>(`/attendance/history?days=${days}`);
}

export type PunchResult = { record: AttendanceRecord; type: 'IN' | 'OUT'; punchTime: string };

/**
 * Records a punch of the type the person chose. Nothing is refused: pressing IN twice records two INs.
 * Only the chosen field changes (IN changes the In time, OUT changes the Out time).
 */
export async function punch(type: 'IN' | 'OUT', onStatus?: (message: string) => void): Promise<PunchResult> {
  if (IS_MOCK_API) {
    onStatus?.('Recording your punch...');
    const record = mockToday();
    const now = nowIso();
    if (type === 'OUT') {
      record.punchOut = now;
      record.status = 'PUNCHED_OUT';
    } else {
      record.punchIn = now;
      record.status = 'PUNCHED_IN';
    }
    return { record: { ...record }, type, punchTime: now };
  }

  // The phone's GPS reading goes with every punch. The server refuses it if you are not at the workplace.
  const location = await getPunchLocation(onStatus);
  onStatus?.('Location found. Confirming you are at the workplace and recording your punch...');
  return apiRequest<PunchResult>('/attendance/punch', {
    method: 'POST',
    // clientTime lets the server notice a phone whose date/time was changed. The recorded time is always the server's.
    body: JSON.stringify({ state: type === 'IN' ? '0' : '1', location, clientTime: Date.now() }),
  });
}

export const statusLabel = (status: AttendanceStatus) =>
  status === 'PUNCHED_IN' ? 'Punched In' : status === 'PUNCHED_OUT' ? 'Punched Out' : 'Not Started';
