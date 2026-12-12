'use client';

import {
  createStandardPublicClientApplication,
  InteractionRequiredAuthError,
  type AccountInfo,
  type IPublicClientApplication,
} from '@azure/msal-browser';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/**
 * Inicio de sesión con Microsoft Entra ID (cuentas de Go).
 *
 * La app web es un cliente público (SPA con PKCE): pide un token para la API con el
 * scope `access_as_user` y la API decide qué puede ver cada persona.
 *
 * Modo desarrollo: con NEXT_PUBLIC_AUTH_MODE=dev se puede pegar un token firmado a mano
 * (ver docs/DESARROLLO.md). Nunca se activa en una compilación de producción.
 */

const CLIENT_ID = process.env.NEXT_PUBLIC_ENTRA_CLIENT_ID ?? '';
const TENANT_ID = process.env.NEXT_PUBLIC_ENTRA_TENANT_ID ?? '';
const API_SCOPE = process.env.NEXT_PUBLIC_API_SCOPE ?? 'api://go-track/access_as_user';
export const DEV_MODE =
  process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_AUTH_MODE === 'dev';
const DEV_TOKEN_KEY = 'go-track.dev-token';

type Status = 'loading' | 'signed-out' | 'signed-in' | 'error';

interface AuthState {
  status: Status;
  error: string | null;
  account: { name: string; username: string } | null;
  getToken: () => Promise<string>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Solo en modo desarrollo. */
  signInWithToken: (token: string) => void;
}

const AuthContext = createContext<AuthState | null>(null);

let msalPromise: Promise<IPublicClientApplication> | null = null;
function msal(): Promise<IPublicClientApplication> {
  msalPromise ??= createStandardPublicClientApplication({
    auth: {
      clientId: CLIENT_ID,
      authority: `https://login.microsoftonline.com/${TENANT_ID}`,
      redirectUri: `${window.location.origin}/auth/callback`,
      postLogoutRedirectUri: window.location.origin,
    },
    cache: { cacheLocation: 'localStorage' },
  });
  return msalPromise;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);

  useEffect(() => {
    if (DEV_MODE) {
      const token = sessionStorage.getItem(DEV_TOKEN_KEY);
      setDevToken(token);
      setStatus(token ? 'signed-in' : 'signed-out');
      return;
    }
    if (!CLIENT_ID || !TENANT_ID) {
      setError('Falta configurar NEXT_PUBLIC_ENTRA_CLIENT_ID y NEXT_PUBLIC_ENTRA_TENANT_ID.');
      setStatus('error');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const app = await msal();
        const result = await app.handleRedirectPromise();
        const active = result?.account ?? app.getActiveAccount() ?? app.getAllAccounts()[0] ?? null;
        if (active) app.setActiveAccount(active);
        if (cancelled) return;
        setAccount(active);
        setStatus(active ? 'signed-in' : 'signed-out');
        if (result) {
          const back = sessionStorage.getItem('go-track.return-to');
          sessionStorage.removeItem('go-track.return-to');
          window.history.replaceState(null, '', back && back.startsWith('/') ? back : '/');
        }
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(async () => {
    if (DEV_MODE) return;
    const path = window.location.pathname + window.location.search;
    if (!path.startsWith('/auth/')) sessionStorage.setItem('go-track.return-to', path);
    const app = await msal();
    await app.loginRedirect({ scopes: [API_SCOPE], prompt: 'select_account' });
  }, []);

  const signOut = useCallback(async () => {
    if (DEV_MODE) {
      sessionStorage.removeItem(DEV_TOKEN_KEY);
      setDevToken(null);
      setStatus('signed-out');
      return;
    }
    const app = await msal();
    await app.logoutRedirect({ account: app.getActiveAccount() ?? undefined });
  }, []);

  const getToken = useCallback(async () => {
    if (DEV_MODE) {
      if (!devToken) throw new Error('Sin sesión');
      return devToken;
    }
    const app = await msal();
    const active = app.getActiveAccount();
    if (!active) throw new Error('Sin sesión');
    try {
      const result = await app.acquireTokenSilent({ scopes: [API_SCOPE], account: active });
      return result.accessToken;
    } catch (e) {
      if (e instanceof InteractionRequiredAuthError) {
        await app.acquireTokenRedirect({ scopes: [API_SCOPE], account: active });
      }
      throw e;
    }
  }, [devToken]);

  const signInWithToken = useCallback((token: string) => {
    if (!DEV_MODE) return;
    sessionStorage.setItem(DEV_TOKEN_KEY, token.trim());
    setDevToken(token.trim());
    setStatus('signed-in');
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      status,
      error,
      account: DEV_MODE
        ? devToken
          ? { name: 'Desarrollo', username: 'token local' }
          : null
        : account
          ? { name: account.name ?? account.username, username: account.username }
          : null,
      getToken,
      signIn,
      signOut,
      signInWithToken,
    }),
    [status, error, account, devToken, getToken, signIn, signOut, signInWithToken],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fuera de AuthProvider');
  return ctx;
}
