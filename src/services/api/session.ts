// Holds the current login token in memory so API calls can attach it.
let token: string | null = null;
let onUnauthorized: ((reason?: string) => void) | null = null;
let onRenewed: (() => void) | null = null;

export const setSessionToken = (t: string | null) => { token = t; };
export const getSessionToken = () => token;
export const setUnauthorizedHandler = (fn: ((reason?: string) => void) | null) => { onUnauthorized = fn; };
export const notifyUnauthorized = (reason?: string) => { onUnauthorized?.(reason); };
export const setTokenRenewedHandler = (fn: (() => void) | null) => { onRenewed = fn; };
export const notifyTokenRenewed = () => { onRenewed?.(); };
