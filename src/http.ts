/** One place for every upstream request: timeout, User-Agent, TTL cache, readable errors. */
import { LRUCache } from "lru-cache";

export class SourceError extends Error {
  constructor(
    readonly source: string,
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

const cache = new LRUCache<string, { body: unknown; fetchedAt: number }>({
  max: 2000,
  maxSize: 50 * 1024 * 1024,
  sizeCalculation: (v) => Math.max(1, JSON.stringify(v.body)?.length ?? 1)
});

export interface FetchOptions {
  source: string;
  ttlMs: number;
  signal?: AbortSignal;
  userAgent: string;
  /** "json" (default) or "text" for HTML pages. */
  as?: "json" | "text";
  /** Turn a status into a message the model can act on; return undefined for the default. */
  describeError?: (status: number, body: unknown) => string | undefined;
}

export function defaultMessage(source: string, status: number): string {
  switch (status) {
    case 404:
      return `${source}: not found. Check the ID or name.`;
    case 429:
      return `${source} is rate limiting us. Wait a minute and try again.`;
    default:
      return status >= 500
        ? `${source} is having problems (HTTP ${status}). Try again later.`
        : `${source} returned HTTP ${status}.`;
  }
}

export async function fetchSource<T>(url: URL | string, opts: FetchOptions): Promise<T> {
  return (await fetchSourceDated<T>(url, opts)).body;
}

/** fetchSource, plus when the answer was read from the Source (earlier than now if it came from the cache). */
export async function fetchSourceDated<T>(url: URL | string, opts: FetchOptions): Promise<{ body: T; fetchedAt: Date }> {
  const key = `${opts.as ?? "json"} ${url.toString()}`;
  const hit = cache.get(key);
  if (hit) return { body: hit.body as T, fetchedAt: new Date(hit.fetchedAt) };

  const signals = [AbortSignal.timeout(20_000)];
  if (opts.signal) signals.push(opts.signal);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": opts.userAgent, Accept: opts.as === "text" ? "text/html" : "application/json" },
      signal: AbortSignal.any(signals)
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new SourceError(opts.source, 0, `${opts.source} did not answer within 20 seconds. Try again later.`);
    }
    throw new SourceError(opts.source, 0, `Could not reach ${opts.source}: ${(error as Error).message}`);
  }

  const raw = await response.text();
  let body: unknown = raw;
  if (opts.as !== "text") {
    try {
      body = JSON.parse(raw);
    } catch {
      if (response.ok) throw new SourceError(opts.source, response.status, `${opts.source} returned something that is not JSON.`);
    }
  }
  if (!response.ok) {
    const message = opts.describeError?.(response.status, body) ?? defaultMessage(opts.source, response.status);
    throw new SourceError(opts.source, response.status, message);
  }
  const fetchedAt = Date.now();
  cache.set(key, { body, fetchedAt }, { ttl: opts.ttlMs });
  return { body: body as T, fetchedAt: new Date(fetchedAt) };
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
