import { isReadableType, readCappedText } from './body.ts';
import type { Resolution } from './dns.ts';
import { checkTarget, type GuardConfig, type TargetRefusal } from './url-guard.ts';

export const MAX_REDIRECTS = 5;
export const REQUEST_TIMEOUT_MS = 10_000;

// The only response headers that leave the fetch: what a crawler reads, and what names the layer that answered.
export const SHOWN_HEADERS = [
  'server',
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'cache-control',
  'location',
  'link',
  'x-robots-tag',
  'retry-after',
  'www-authenticate',
  'via',
  'x-cache',
  'cf-mitigated',
  'cf-cache-status',
  'x-datadome',
  'x-iinfo',
  'x-cdn',
  'x-sucuri-id',
  'x-sucuri-block',
  'x-vercel-mitigated',
  'x-akamai-transformed',
  'crawler-price',
  'content-signal',
  'content-usage',
] as const;

export interface FetchPlan {
  userAgent: string;
  accept: string;
  maxBytes: number;
  /** Extra request headers, for example one that tells whoever reads the logs who sent the request. */
  headers?: Record<string, string>;
}

export interface Hop {
  url: string;
  status: number;
  location?: string;
}

export type FetchFailure =
  | 'blocked_target'
  | 'blocked_address'
  | 'dns_failed'
  | 'timeout'
  | 'too_many_redirects'
  | 'redirect_loop'
  | 'bad_redirect'
  | 'network';

export interface FetchedPage {
  ok: true;
  requestedUrl: string;
  finalUrl: string;
  chain: Hop[];
  status: number;
  headers: Record<string, string>;
  contentType: string;
  /** Absent when the type is not text: the body was not read. */
  body?: string;
  bytes: number;
  truncated: boolean;
  bom: boolean;
  validUtf8: boolean;
  ttfbMs: number;
  totalMs: number;
}

export interface FailedFetch {
  ok: false;
  requestedUrl: string;
  chain: Hop[];
  failure: FetchFailure;
  /** The URL the failure happened on: the first one, or a redirect target. */
  at: string;
  refusal?: TargetRefusal;
}

export type FetchOutcome = FetchedPage | FailedFetch;

export interface SafeFetchDeps {
  fetch: typeof fetch;
  resolve(hostname: string): Promise<Resolution>;
  guard: GuardConfig;
  now(): number;
  /** Epoch milliseconds after which no request is opened. */
  deadline: number;
}

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

function shownHeaders(headers: Headers): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const name of SHOWN_HEADERS) {
    const value = headers.get(name);
    if (value !== null) shown[name] = value.slice(0, 500);
  }
  return shown;
}

type Hopped = { response: Response; url: URL } | { failure: FetchFailure; refusal?: TargetRefusal };

/** Checks one URL of the chain, text then addresses, and requests it. */
async function requestHop(current: string, chain: Hop[], plan: FetchPlan, deps: SafeFetchDeps): Promise<Hopped> {
  const target = checkTarget(current, deps.guard);
  if (!target.ok) return { failure: 'blocked_target', refusal: target.refusal };
  if (chain.some((earlier) => earlier.url === target.url.href)) return { failure: 'redirect_loop' };

  const resolution = await deps.resolve(target.url.hostname);
  if (!resolution.ok) return { failure: resolution.failure };

  const remaining = Math.min(REQUEST_TIMEOUT_MS, deps.deadline - deps.now());
  if (remaining <= 0) return { failure: 'timeout' };
  try {
    const response = await deps.fetch(target.url.href, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': plan.userAgent, Accept: plan.accept, 'Accept-Encoding': 'gzip, br', ...plan.headers },
      signal: AbortSignal.timeout(remaining),
    });
    return { response, url: target.url };
  } catch (error) {
    return { failure: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}

async function readAnswer(response: Response, maxBytes: number) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!isReadableType(contentType)) {
    await response.body?.cancel();
    return { contentType, body: undefined, bytes: 0, truncated: false, bom: false, validUtf8: true };
  }
  const read = await readCappedText(response.body, maxBytes);
  return {
    contentType,
    body: read.text,
    bytes: read.bytes,
    truncated: read.truncated,
    bom: read.bom,
    validUtf8: read.validUtf8,
  };
}

/**
 * The only function that opens a connection to a visitor-supplied host. One GET, no retry. Redirects are followed by
 * hand: every target goes through the same text and address checks as the first URL, so a public page cannot send the
 * request to a private address.
 */
export async function safeFetch(input: string, plan: FetchPlan, deps: SafeFetchDeps): Promise<FetchOutcome> {
  const chain: Hop[] = [];
  const started = deps.now();
  const fail = (failure: FetchFailure, at: string, refusal?: TargetRefusal): FailedFetch => ({
    ok: false,
    requestedUrl: input,
    chain,
    failure,
    at,
    refusal,
  });

  let current = input;
  for (let hop = 0; ; hop++) {
    const hopped = await requestHop(current, chain, plan, deps);
    if ('failure' in hopped) return fail(hopped.failure, current, hopped.refusal);
    const { response, url } = hopped;
    const ttfbMs = deps.now() - started;

    if (isRedirect(response.status)) {
      const location = response.headers.get('location');
      chain.push({ url: url.href, status: response.status, location: location ?? undefined });
      await response.body?.cancel();
      if (!location || !URL.canParse(location, url.href)) return fail('bad_redirect', current);
      if (hop === MAX_REDIRECTS) return fail('too_many_redirects', current);
      current = new URL(location, url).href;
      continue;
    }

    chain.push({ url: url.href, status: response.status });
    const answer = await readAnswer(response, plan.maxBytes).catch(() => undefined);
    if (!answer) return fail('timeout', current);
    return {
      ok: true,
      requestedUrl: input,
      finalUrl: url.href,
      chain,
      status: response.status,
      headers: shownHeaders(response.headers),
      ...answer,
      ttfbMs,
      totalMs: deps.now() - started,
    };
  }
}
