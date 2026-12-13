import type { PaginatedResponse, PaginationMeta } from '@/domain/nch2728';

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
export const API_PUBLIC_BASE_URL: string =
  import.meta.env.VITE_API_PUBLIC_BASE_URL ?? '/api/public';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    request_id?: string;
    details?: Record<string, unknown>;
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const ACTIVE_ORG_STORAGE_KEY = 'otec_active_org_id';

function readStoredTenant(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors (private mode / restricted environments)
  }
  return null;
}

function writeStoredTenant(organizationId: string | null): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (organizationId) {
        window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, organizationId);
      } else {
        window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

interface AuthContext {
  token: string | null;
  organizationId: string | null;
}

let generation = 0;
const auth: AuthContext = { token: null, organizationId: readStoredTenant() };

type TenantListener = (organizationId: string | null) => void;
const tenantListeners = new Set<TenantListener>();

export function setAuthToken(token: string | null): void {
  generation++;
  auth.token = token;
}

export function getTenant(): string | null {
  return auth.organizationId;
}

export function setTenant(organizationId: string | null): void {
  if (auth.organizationId !== organizationId || !organizationId) generation++;
  auth.organizationId = organizationId;
  writeStoredTenant(organizationId);
  tenantListeners.forEach((listener) => listener(organizationId));
}

export function subscribeTenant(listener: TenantListener): () => void {
  tenantListeners.add(listener);
  return () => {
    tenantListeners.delete(listener);
  };
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  /** Override base URL (e.g. '/api' for health or '/api/public' for zero-login routes). */
  baseUrl?: string;
  /** Skip attaching auth/tenant headers (for public zero-login endpoints). */
  public?: boolean;
  /** Internal guard to prevent recursive refresh retries. */
  _retriedAfterRefresh?: boolean;
}

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefreshSessionCookie(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (auth.organizationId) headers['X-Organization-Id'] = auth.organizationId;
      const res = await withSessionLock(() =>
        fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers,
          credentials: 'include',
        }),
      );
      return res.ok;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function shouldAttemptAutoRefresh(path: string, opts: RequestOptions, status: number): boolean {
  if (status !== 401 || opts.public || opts._retriedAfterRefresh) return false;
  return !path.startsWith('/auth/');
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const started = generation;
  const assertCurrent = () => {
    if (!opts.public && generation !== started)
      throw new ApiError(409, 'changed', 'Cambió la sesión o el OTEC.');
  };
  const base = opts.baseUrl ?? (opts.public ? API_PUBLIC_BASE_URL : API_BASE_URL);
  const qs = opts.query
    ? Object.entries(opts.query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const url = `${base}${path}${qs ? `?${qs}` : ''}`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (!opts.public) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
    if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
    if (auth.organizationId) headers['X-Organization-Id'] = auth.organizationId;
  }

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    credentials: opts.public ? 'same-origin' : 'include',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

  assertCurrent();
  if (shouldAttemptAutoRefresh(path, opts, res.status)) {
    const refreshed = await tryRefreshSessionCookie();
    assertCurrent();
    if (refreshed) {
      return apiRequest<T>(path, { ...opts, _retriedAfterRefresh: true });
    }
  }

  if (!res.ok) {
    let parsed: Partial<ApiErrorBody> | undefined;
    try {
      parsed = (await res.json()) as Partial<ApiErrorBody>;
    } catch {
      parsed = undefined;
    }
    throw new ApiError(
      res.status,
      parsed?.error?.code ?? 'unknown_error',
      parsed?.error?.message ?? res.statusText,
      parsed?.error?.request_id,
      parsed?.error?.details,
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Unwraps the standard backend `{ data: T }` envelope. */
export async function apiData<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const envelope = await apiRequest<{ data: T }>(path, opts);
  return envelope.data;
}

/** Unwraps `{ data: T }` from a public zero-login `/api/public/*` endpoint. */
export async function apiPublicData<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  return apiData<T>(path, { ...opts, public: true });
}

/** Returns `{ data: T[], meta: PaginationMeta }` from a list endpoint. */
export async function apiPaginated<T>(
  path: string,
  opts: RequestOptions = {},
): Promise<PaginatedResponse<T>> {
  const res = await apiRequest<{ data: T[]; meta?: PaginationMeta }>(path, opts);
  return {
    data: res.data,
    meta: res.meta ?? { total: res.data.length, limit: res.data.length, offset: 0 },
  };
}

/** Fetches a binary blob (e.g. ZIP/PDF) from an authenticated endpoint with standard ApiError parsing. */
export async function apiBlob(path: string, opts: RequestOptions = {}): Promise<Blob> {
  const started = generation;
  const assertCurrent = () => {
    if (!opts.public && generation !== started)
      throw new ApiError(409, 'changed', 'Cambió la sesión o el OTEC.');
  };
  const base = opts.baseUrl ?? (opts.public ? API_PUBLIC_BASE_URL : API_BASE_URL);
  const qs = opts.query
    ? Object.entries(opts.query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const url = `${base}${path}${qs ? `?${qs}` : ''}`;

  const headers: Record<string, string> = {};
  if (!opts.public) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
    if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
    if (auth.organizationId) headers['X-Organization-Id'] = auth.organizationId;
  }

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    credentials: opts.public ? 'same-origin' : 'include',
    signal: opts.signal,
  });

  assertCurrent();
  if (shouldAttemptAutoRefresh(path, opts, res.status)) {
    const refreshed = await tryRefreshSessionCookie();
    assertCurrent();
    if (refreshed) {
      return apiBlob(path, { ...opts, _retriedAfterRefresh: true });
    }
  }

  if (!res.ok) {
    let parsed: Partial<ApiErrorBody> | undefined;
    try {
      parsed = (await res.json()) as Partial<ApiErrorBody>;
    } catch {
      parsed = undefined;
    }
    throw new ApiError(
      res.status,
      parsed?.error?.code ?? 'unknown_error',
      parsed?.error?.message ?? res.statusText,
      parsed?.error?.request_id,
      parsed?.error?.details,
    );
  }
  return res.blob();
}

export function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('otec-session', fn) : fn();
}
