import { isTokenExpired, getTokenExpiryMs } from './auth-storage';

const TOKEN_KEY = 'nevo_jwt';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  const token = window.localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  if (isTokenExpired(token)) {
    window.localStorage.removeItem(TOKEN_KEY);
    return null;
  }
  return token;
}

export function setToken(token: string): void {
  if (typeof window === 'undefined') return;
  if (isTokenExpired(token)) {
    window.localStorage.removeItem(TOKEN_KEY);
    return;
  }
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_KEY);
}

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

/**
 * Single place to clear all auth data: the stored token plus the wallet
 * store's in-memory auth state. The store import is lazy to avoid a module
 * cycle between the store and this module.
 */
export function clearAuth(): void {
  clearToken();

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useWalletStore } = require('@/src/store/walletStore') as {
      useWalletStore?: {
        setState: (partial: Record<string, unknown>) => void;
      };
    };
    useWalletStore?.setState({ accessToken: null, isAuthenticated: false });
  } catch {
    // Store module not available (e.g. in tests); token is already cleared.
  }
}
