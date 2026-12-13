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
import { getTenant, setTenant, subscribeTenant } from '@/api/client';
import { api } from '@/api/endpoints';
import type { OrganizationSummary } from '@/domain/nch2728';

interface TenantContextValue {
  switchKey?: number;
  organizations: OrganizationSummary[];
  activeOrganizationId: string | null;
  activeOrganization: OrganizationSummary | null;
  isLoadingOrganizations: boolean;
  hasConsultantAccess: boolean;
  canManageBilling: boolean;
  switchOrganization: (organizationId: string) => void;
}

const TenantContext = createContext<TenantContextValue | null>(null);

const GLOBAL_QUERY_KEYS = new Set(['auth', 'organizations', 'consultant-organizations']);

export function TenantProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [switchKey, setSwitchKey] = useState(0);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(() => getTenant());

  useEffect(() => {
    return subscribeTenant((nextId) => {
      setActiveOrgId(nextId);
    });
  }, []);

  const orgsQuery = useQuery({
    queryKey: ['organizations'],
    queryFn: async () => {
      if (typeof api.organizations !== 'function') {
        return [] as OrganizationSummary[];
      }
      return api.organizations();
    },
    staleTime: 60_000,
    retry: false,
  });

  const organizations = useMemo(() => orgsQuery.data ?? [], [orgsQuery.data]);

  // If no tenant is selected yet (or persisted tenant is no longer in memberships),
  // align active tenant to the first accessible organization.
  useEffect(() => {
    if (organizations.length === 0) return;
    const isValid = activeOrgId && organizations.some((org) => org.id === activeOrgId);
    if (!isValid) {
      const firstId = organizations[0].id;
      setTenant(firstId);
      setActiveOrgId(firstId);
    }
  }, [organizations, activeOrgId]);

  const switchOrganization = useCallback(
    (organizationId: string) => {
      if (!organizationId) return;
      const filter = {
        predicate: (q: { queryKey: readonly unknown[] }) =>
          !GLOBAL_QUERY_KEYS.has(String(q.queryKey[0])),
      };
      void queryClient.cancelQueries(filter);
      queryClient.removeQueries(filter);
      setTenant(organizationId);
      setSwitchKey((k) => k + 1);
      setActiveOrgId(organizationId);
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const rootKey = String(query.queryKey[0] ?? '');
          return !GLOBAL_QUERY_KEYS.has(rootKey);
        },
      });
    },
    [queryClient],
  );

  const activeOrganization = useMemo(
    () => organizations.find((o) => o.id === activeOrgId) ?? organizations[0] ?? null,
    [organizations, activeOrgId],
  );

  const hasConsultantAccess = useMemo(
    () => organizations.some((org) => org.role === 'consultant'),
    [organizations],
  );

  const canManageBilling = useMemo(() => {
    if (!activeOrganization?.role) return false;
    return activeOrganization.role === 'owner' || activeOrganization.role === 'admin';
  }, [activeOrganization]);

  const value = useMemo<TenantContextValue>(
    () => ({
      organizations,
      switchKey,
      activeOrganizationId: activeOrganization?.id ?? activeOrgId,
      activeOrganization,
      isLoadingOrganizations: orgsQuery.isLoading,
      hasConsultantAccess,
      canManageBilling,
      switchOrganization,
    }),
    [
      organizations,
      switchKey,
      activeOrganization,
      activeOrgId,
      orgsQuery.isLoading,
      hasConsultantAccess,
      canManageBilling,
      switchOrganization,
    ],
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    return {
      organizations: [],
      activeOrganizationId: getTenant(),
      activeOrganization: null,
      isLoadingOrganizations: false,
      hasConsultantAccess: false,
      canManageBilling: true,
      switchOrganization: (orgId: string) => setTenant(orgId),
    };
  }
  return ctx;
}
