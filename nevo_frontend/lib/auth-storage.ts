const TOKEN_KEY = 'nevo_jwt';

interface JwtPayload {
  exp?: number;
  [key: string]: unknown;
}

function decodeBase64Url(input: string): string | null {
  if (typeof atob === 'undefined') return null;

  try {
    const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      '='
    );
    return atob(padded);
  } catch {
    return null;
  }
}

export function decodeTokenPayload(token: string | null): JwtPayload | null {
  const payloadSegment = token?.split('.')[1];
  if (!payloadSegment) return null;

  const decoded = decodeBase64Url(payloadSegment);
  if (!decoded) return null;

  try {
    const payload: unknown = JSON.parse(decoded);
    return typeof payload === 'object' && payload !== null
      ? (payload as JwtPayload)
      : null;
  } catch {
    return null;
  }
}

export function getTokenExpiryMs(token: string | null): number | null {
  const exp = decodeTokenPayload(token)?.exp;
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
}

export function isTokenExpired(
  token: string | null,
  now: number = Date.now()
): boolean {
  if (!token) return true;
  const expiry = getTokenExpiryMs(token);
  return expiry !== null && expiry <= now;
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_KEY);
}
