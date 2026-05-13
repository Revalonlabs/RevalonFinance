/**
 * Revalon SDK — typed fetch wrapper for /api/v1/*
 *
 * Browser usage: requests are proxied via Next.js rewrites to the Go API.
 * Server usage: pass `baseUrl` directly.
 */

export interface RevalonClientOptions {
  baseUrl?: string;
  /** Returns a Privy access token (or undefined for public calls). */
  getAccessToken?: () => Promise<string | undefined> | string | undefined;
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
}

export class RevalonAPIError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  constructor(status: number, code: string, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class RevalonClient {
  private readonly baseUrl: string;
  private readonly getAccessToken?: RevalonClientOptions['getAccessToken'];
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;

  constructor(opts: RevalonClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? '').replace(/\/$/, '');
    this.getAccessToken = opts.getAccessToken;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.defaultHeaders = opts.defaultHeaders ?? {};
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    init: { auth?: boolean; signal?: AbortSignal } = {},
  ): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...this.defaultHeaders,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    if (init.auth !== false && this.getAccessToken) {
      const token = await this.getAccessToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await this.fetchImpl(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: init.signal,
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      const errBody = (parsed as { error?: { code?: string; message?: string } } | null) ?? null;
      throw new RevalonAPIError(
        res.status,
        errBody?.error?.code ?? 'http_error',
        errBody?.error?.message ?? `HTTP ${res.status} on ${method} ${path}`,
        parsed,
      );
    }
    return parsed as T;
  }

  get<T>(path: string, opts?: { auth?: boolean; signal?: AbortSignal }) {
    return this.request<T>('GET', path, undefined, opts);
  }
  post<T>(path: string, body?: unknown, opts?: { auth?: boolean; signal?: AbortSignal }) {
    return this.request<T>('POST', path, body, opts);
  }
  put<T>(path: string, body?: unknown, opts?: { auth?: boolean; signal?: AbortSignal }) {
    return this.request<T>('PUT', path, body, opts);
  }
  patch<T>(path: string, body?: unknown, opts?: { auth?: boolean; signal?: AbortSignal }) {
    return this.request<T>('PATCH', path, body, opts);
  }
  delete<T>(path: string, opts?: { auth?: boolean; signal?: AbortSignal }) {
    return this.request<T>('DELETE', path, undefined, opts);
  }
}
