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

interface AuthContext {
  token: string | null;
  organizationId: string | null;
}

const auth: AuthContext = { token: null, organizationId: null };

// TODO: wire to real auth (JWT/Cognito session) and tenant switcher.
export function setAuthToken(token: string | null): void {
  auth.token = token;
}
export function setTenant(organizationId: string | null): void {
  auth.organizationId = organizationId;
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
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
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
    if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
    if (auth.organizationId) headers['X-Organization-Id'] = auth.organizationId;
  }

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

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
