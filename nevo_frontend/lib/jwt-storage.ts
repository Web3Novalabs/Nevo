import {
  clearToken,
  getToken,
  getTokenExpiryMs,
  isTokenExpired,
  setToken,
} from './auth-storage';

export { clearToken, getToken, setToken };

export function getStoredAccessToken(): string | null {
  return getToken();
}

export function getStoredAccessTokenExpiry(): number | null {
  return getTokenExpiryMs(getToken());
}

export function isStoredTokenExpired(): boolean {
  return isTokenExpired(getToken());
}

export function clearJwt(): void {
  clearToken();
}

export function clearAuth(): void {
  clearToken();
}
