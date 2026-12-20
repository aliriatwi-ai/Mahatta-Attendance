import { IS_MOCK_API, MOCK_CREDENTIALS } from '../../constants/mockConfig';
import { AuthSession } from '../../types';
import { mockEmployee } from './mockData';
import { apiRequest } from './client';
import { getDeviceInfo } from '../device';
import { passwordProblem } from '../../utils/validation';

export async function login(
  employeeCode: string,
  password: string,
  rememberMe: boolean,
): Promise<AuthSession> {
  const code = employeeCode.trim();
  if (!code || !password) throw new Error('Enter your employee code and password.');

  if (IS_MOCK_API) {
    if (code !== MOCK_CREDENTIALS.employeeCode || password !== MOCK_CREDENTIALS.password) {
      throw new Error('Invalid employee code or password.');
    }
    return { token: 'mock-token', employee: mockEmployee, rememberMe };
  }

  const device = await getDeviceInfo();
  const res = await apiRequest<Pick<AuthSession, 'token' | 'employee' | 'sessionIdleMinutes'>>('/auth/login', {
    method: 'POST',
    auth: false,
    body: JSON.stringify({ employeeCode: code, password, device }),
  });
  return { ...res, rememberMe };
}

export async function forgotPassword(employeeCode: string) {
  const code = employeeCode.trim();
  if (!code) throw new Error('Please enter your employee code.');
  if (IS_MOCK_API) return true;

  await apiRequest('/auth/forgot-password', {
    method: 'POST',
    auth: false,
    body: JSON.stringify({ employeeCode: code }),
  });
  return true;
}

export async function resetPassword(employeeCode: string, code: string, newPassword: string) {
  const emp = employeeCode.trim();
  if (!emp || !code.trim()) throw new Error('Enter your employee code and the 6-digit code from the email.');
  const problem = passwordProblem(newPassword, emp);
  if (problem) throw new Error(problem);

  if (IS_MOCK_API) {
    if (code.trim() !== '123456') throw new Error('Invalid or expired code. (Demo mode: use 123456)');
    return true;
  }

  await apiRequest('/auth/reset-password', {
    method: 'POST',
    auth: false,
    body: JSON.stringify({ employeeCode: emp, code: code.trim(), newPassword }),
  });
  return true;
}
