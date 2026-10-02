import "server-only";

import { APS_BASE, USERINFO_URL } from "./endpoints";

export { APS_BASE } from "./endpoints";

/**
 * Credentials for one APS call. Live sources are built from the signed-in
 * user's session, so Autodesk enforces that person's permissions on every
 * request; nothing in Change Lab writes with an app-only token.
 */
export type ApsCredentials = {
  accessToken: string;
  /** Optional Forma Admin region hint: US | EMEA | AUS. */
  region?: string;
};

export class ApsError extends Error {
  // Assigned in the body rather than via parameter properties: those need a
  // TypeScript emit step, and the tests run this source directly through Node's
  // strip-only type stripping.
  readonly status: number;
  readonly url: string;
  readonly body: string;

  constructor(status: number, url: string, body: string) {
    super(`${status} from ${url}: ${summarise(body)}`);
    this.name = "ApsError";
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

function summarise(body: string): string {
  try {
    const parsed = JSON.parse(body);
    const errors = Array.isArray(parsed.errors) ? parsed.errors[0] : undefined;
    return (
      parsed.detail ??
      parsed.title ??
      parsed.developerMessage ??
      parsed.errorMessage ??
      parsed.message ??
      parsed.reason ??
      errors?.detail ??
      errors?.title ??
      body.slice(0, 300)
    );
  } catch {
    return body.slice(0, 300);
  }
}

export type ApsFetchOptions = {
  method?: string;
  body?: unknown;
  /** Send the Region header, which Forma Admin endpoints accept. */
  regional?: boolean;
  searchParams?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
  /** JSON:API endpoints (Data Management writes) need their own content type. */
  contentType?: string;
};

/** Injected in tests so APS modules can be exercised without the network. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

declare global {
  // eslint-disable-next-line no-var
  var __changeLabFetch: FetchLike | undefined;
}

function doFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  return (globalThis.__changeLabFetch ?? fetch)(input, init);
}

/**
 * Calls an APS endpoint.
 *
 * Retries read requests on 429 and 5xx with backoff. Writes are sent once:
 * a server can finish a POST/PATCH/DELETE before returning an error, and a
 * retry could repeat a permission change or create a second project.
 */
export async function apsFetch<T>(
  credentials: ApsCredentials,
  path: string,
  options: ApsFetchOptions = {},
): Promise<T> {
  const url = new URL(path.startsWith("http") ? path : `${APS_BASE}${path}`);
  // Pagination links come from response bodies. Never forward the user's
  // bearer token to an arbitrary origin embedded in one of those links.
  const origins = new Set([new URL(APS_BASE).origin, new URL(USERINFO_URL).origin]);
  if (!origins.has(url.origin) || url.username || url.password) {
    throw new Error("APS request URL is outside the permitted Autodesk origins.");
  }
  for (const [key, value] of Object.entries(options.searchParams ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.accessToken}`,
    Accept: "application/json",
    ...options.headers,
  };
  if (options.body !== undefined) headers["Content-Type"] = options.contentType ?? "application/json";
  if (options.regional && credentials.region) headers["Region"] = credentials.region;

  const method = (options.method ?? "GET").toUpperCase();
  const maxAttempts = method === "GET" || method === "HEAD" ? 4 : 1;

  let lastError: ApsError | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await doFetch(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
    });

    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }

    const body = await res.text();
    lastError = new ApsError(res.status, url.toString(), body);

    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt === maxAttempts - 1) break;

    const retryAfter = Number(res.headers.get("Retry-After"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, 20_000)
      : 500 * 2 ** attempt;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  throw lastError ?? new Error(`Request to ${url} failed`);
}

/** Walks an offset/limit paginated Forma collection to the end. */
export async function apsPaginate<T>(
  credentials: ApsCredentials,
  path: string,
  options: ApsFetchOptions & { limit?: number; maxPages?: number } = {},
): Promise<T[]> {
  const limit = options.limit ?? 100;
  const maxPages = options.maxPages ?? 100;
  const collected: T[] = [];

  for (let page = 0; page < maxPages; page++) {
    const body = await apsFetch<{
      results?: T[];
      pagination?: { totalResults?: number; limit?: number; offset?: number };
    }>(credentials, path, {
      ...options,
      searchParams: { ...options.searchParams, limit, offset: page * limit },
    });

    const results = body?.results ?? [];
    collected.push(...results);
    if (results.length < limit) break;
    const total = body?.pagination?.totalResults;
    if (typeof total === "number" && collected.length >= total) break;
  }

  return collected;
}

/**
 * Runs async work over items with bounded concurrency, preserving order.
 * Capture walks hundreds of folders; unbounded fan-out would trip rate limits.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
