import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  getPublicKey,
  connect,
  disconnect,
  selectWallet,
  signWithWallet,
  type WalletId,
} from '@/app/stellar-wallets-kit';
import { clearToken, getToken, setToken } from '@/lib/jwt-storage';
import { getAccountBalances, type AccountBalances } from '@/lib/stellar';
import { fetchAuthChallenge, verifyAuthSignature } from '@/lib/api-client';

export function getTokenExpiry(
  token: string | null | undefined
): number | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      '='
    );
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

export function isTokenValid(token: string | null | undefined): boolean {
  const exp = getTokenExpiry(token);
  return exp !== null && exp * 1000 > Date.now();
}

let logoutTimer: ReturnType<typeof setTimeout> | null = null;

function clearLogoutTimer() {
  if (logoutTimer !== null) {
    clearTimeout(logoutTimer);
    logoutTimer = null;
  }
}

interface WalletState {
  publicKey: string | null;
  accessToken: string | null;
  balances: AccountBalances | null;
  selectedWalletId: WalletId | null;
  loading: boolean;
  isAuthenticated: boolean;
  reauthRequired: boolean;
  error: string | null;
  connectWallet: (
    walletIdOrOnSuccess?: WalletId | (() => void),
    onSuccess?: () => void
  ) => Promise<void>;
  disconnectWallet: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  initialize: () => Promise<void>;
  setAccessToken: (token: string) => void;
  handleTokenExpiry: () => void;
  dismissReauth: () => void;
  clearAuth: () => void;
}

export const useWalletStore = create<WalletState>()(
  persist(
    (set, get) => ({
      publicKey: null,
      accessToken: null,
      balances: null,
      selectedWalletId: null,
      loading: true,
      isAuthenticated: false,
      reauthRequired: false,
      error: null,

      initialize: async () => {
        try {
          const key = await getPublicKey();
          const balances = key ? await getAccountBalances(key) : null;
          const token = getToken();
          const valid = isTokenValid(token);

          if (token && valid) {
            get().setAccessToken(token);
          } else {
            clearLogoutTimer();
            if (token) clearToken();
          }

          set({
            publicKey: key,
            balances,
            loading: false,
            isAuthenticated: !!key && valid,
            accessToken: valid ? token : null,
            reauthRequired: !!key && !!token && !valid,
          });
        } catch (err) {
          set({
            loading: false,
            error:
              err instanceof Error
                ? err.message
                : 'Wallet initialization failed',
          });
        }
      },

      connectWallet: async (walletIdOrOnSuccess, onSuccess) => {
        const walletId =
          typeof walletIdOrOnSuccess === 'string' ? walletIdOrOnSuccess : null;
        const callback =
          typeof walletIdOrOnSuccess === 'function'
            ? walletIdOrOnSuccess
            : onSuccess;

        set({ loading: true, error: null });
        try {
          if (walletId) {
            selectWallet(walletId);
            set({ selectedWalletId: walletId });
          }

          await connect(async () => {
            const key = await getPublicKey();
            if (!key)
              throw new Error('Could not get the connected wallet address');

            const balances = await getAccountBalances(key);
            const { nonce } = await fetchAuthChallenge(key);
            const signature = await signWithWallet(nonce);
            const { accessToken } = await verifyAuthSignature(
              key,
              nonce,
              signature
            );

            set({
              publicKey: key,
              balances,
              loading: false,
              selectedWalletId: walletId ?? get().selectedWalletId,
            });
            get().setAccessToken(accessToken);
            callback?.();
          });
        } catch (err) {
          set({
            loading: false,
            error:
              err instanceof Error
                ? err.message
                : 'Wallet authentication failed',
          });
          throw err;
        }
      },

      disconnectWallet: async () => {
        await disconnect();
        get().clearAuth();
      },

      refreshBalances: async () => {
        const { publicKey } = get();
        if (!publicKey) return;
        const balances = await getAccountBalances(publicKey);
        set({ balances });
      },

      setAccessToken: (token) => {
        clearLogoutTimer();
        if (!isTokenValid(token)) {
          clearToken();
          set({
            accessToken: null,
            isAuthenticated: false,
            reauthRequired: !!get().publicKey,
          });
          return;
        }

        setToken(token);
        const exp = getTokenExpiry(token);
        set({
          accessToken: token,
          isAuthenticated: !!get().publicKey,
          reauthRequired: false,
          error: null,
        });

        if (exp !== null) {
          logoutTimer = setTimeout(
            () => get().handleTokenExpiry(),
            Math.max(0, exp * 1000 - Date.now())
          );
        }
      },

      handleTokenExpiry: () => {
        clearLogoutTimer();
        clearToken();
        set({
          accessToken: null,
          isAuthenticated: false,
          reauthRequired: !!get().publicKey,
        });
      },

      dismissReauth: () => set({ reauthRequired: false }),

      clearAuth: () => {
        clearLogoutTimer();
        clearToken();
        set({
          publicKey: null,
          accessToken: null,
          balances: null,
          selectedWalletId: null,
          isAuthenticated: false,
          reauthRequired: false,
          error: null,
        });
      },
    }),
    {
      name: 'nevo-wallet',
      partialize: (state) => ({
        publicKey: state.publicKey,
        selectedWalletId: state.selectedWalletId,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const token = getToken();
        if (token && isTokenValid(token)) {
          state.setAccessToken(token);
        } else {
          clearLogoutTimer();
          if (token) clearToken();
          state.accessToken = null;
          state.isAuthenticated = false;
          state.reauthRequired = !!state.publicKey && !!token;
        }
      },
    }
  )
);
