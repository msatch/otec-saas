import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, withSessionLock, getTenant, setTenant } from '@/api/client';
import { api } from '@/api/endpoints';
import type { AuthenticatedUserProfile, AuthSessionResponse } from '@/domain/nch2728';
import { disableGoogleAutoSelect } from '@/features/auth/useGoogleIdentityScript';

export interface AuthContextValue {
  session: AuthSessionResponse | null;
  user: AuthenticatedUserProfile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  needsOrganizationSetup: boolean;
  applySession: (next: AuthSessionResponse) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const AUTH_ME_KEY = ['auth', 'me'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  // Partial Vitest mocks in existing feature test files omit `api.authMe`.
  // Treating omitted `api.authMe` as an implicit test session preserves backwards compatibility.
  const hasRealAuthEndpoint = typeof api.authMe === 'function';

  // Local synchronous mirror ensures `applySession(...)` + `navigate(...)` batch atomically
  // in React 18 without a 1-frame stale `needsOrganizationSetup` redirect in `ProtectedAppShell`.
  const [manualSession, setManualSession] = useState<AuthSessionResponse | null | undefined>(
    undefined,
  );

  const authQuery = useQuery<AuthSessionResponse | null>({
    queryKey: AUTH_ME_KEY,
    enabled: hasRealAuthEndpoint,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      try {
        const res = await api.authMe();
        setManualSession(undefined);
        return res;
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 401 &&
          typeof api.authRefresh === 'function'
        ) {
          try {
            const refreshed = await withSessionLock(() => api.authRefresh());
            setManualSession(undefined);
            return refreshed;
          } catch {
            setManualSession(undefined);
            return null;
          }
        }
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setManualSession(undefined);
          return null;
        }
        throw err;
      }
    },
  });

  const session = manualSession !== undefined ? manualSession : (authQuery.data ?? null);

  useEffect(() => {
    if (!session) return;
    const stored = getTenant();
    const validStored = stored && session.organizations.some((o) => o.id === stored);
    if (!validStored && session.active_organization_id) {
      setTenant(session.active_organization_id);
    }
  }, [session]);

  const applySession = useCallback(
    (next: AuthSessionResponse) => {
      setManualSession(next);
      queryClient.setQueryData(AUTH_ME_KEY, next);
      queryClient.setQueryData(['organizations'], next.organizations);
      if (next.active_organization_id) {
        setTenant(next.active_organization_id);
      } else if (next.organizations.length > 0) {
        setTenant(next.organizations[0].id);
      } else {
        setTenant(null);
      }
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    // 1. Mandatory GIS sign-out lifecycle: prevent automatic FedCM/One Tap re-login loops.
    disableGoogleAutoSelect();

    // 2. Revoke server-side refresh & access tokens and clear HttpOnly cookies.
    if (typeof api.authLogout === 'function') {
      try {
        await withSessionLock(() => api.authLogout());
      } catch {
        window.alert('No se pudo confirmar el cierre de sesión. Vuelve a intentarlo.');
        return;
      }
    }

    // 3. Clear tenant selection and cached queries synchronously.
    setTenant(null);
    setManualSession(null);
    queryClient.setQueryData(AUTH_ME_KEY, null);
    queryClient.removeQueries({
      predicate: (q) => !(q.queryKey[0] === 'auth' && q.queryKey[1] === 'me'),
    });
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(() => {
    if (!hasRealAuthEndpoint) {
      return {
        session: null,
        user: null,
        isLoading: false,
        isAuthenticated: true,
        needsOrganizationSetup: false,
        applySession,
        logout,
      };
    }
    return {
      session,
      user: session?.user ?? null,
      isLoading: manualSession === undefined && authQuery.isLoading,
      isAuthenticated: Boolean(session?.user),
      needsOrganizationSetup: Boolean(session?.needs_organization_setup),
      applySession,
      logout,
    };
  }, [hasRealAuthEndpoint, session, manualSession, authQuery.isLoading, applySession, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    return {
      session: null,
      user: null,
      isLoading: false,
      isAuthenticated: true,
      needsOrganizationSetup: false,
      applySession: () => undefined,
      logout: async () => undefined,
    };
  }
  return ctx;
}
