// Set EXPO_PUBLIC_USE_MOCK_API=true for offline testing with the fake login below.
export const IS_MOCK_API = process.env.EXPO_PUBLIC_USE_MOCK_API === 'true';

// URL of the Mahatta backend (the /server folder), e.g. http://192.168.1.20:3000
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL || '').replace(/\/+$/, '');

export const MOCK_CREDENTIALS = { employeeCode: '4321', password: '123456' };
