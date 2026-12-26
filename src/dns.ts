import { isBlockedAddress } from './ip-ranges.ts';

const RESOLVER = 'https://cloudflare-dns.com/dns-query';
const RECORD_TYPES = { A: 1, AAAA: 28 } as const;

export type Resolution =
  { ok: true; addresses: string[] } | { ok: false; failure: 'dns_failed' | 'blocked_address'; address?: string };

interface DnsAnswer {
  Status?: number;
  Answer?: { type?: number; data?: string }[];
}

async function lookup(
  hostname: string,
  type: keyof typeof RECORD_TYPES,
  send: typeof fetch,
): Promise<string[] | undefined> {
  const response = await send(`${RESOLVER}?name=${encodeURIComponent(hostname)}&type=${type}`, {
    headers: { Accept: 'application/dns-json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return undefined;
  const answer = (await response.json()) as DnsAnswer;
  if (answer.Status !== 0) return undefined;
  return (answer.Answer ?? [])
    .filter((record) => record.type === RECORD_TYPES[type])
    .flatMap((record) => record.data ?? []);
}

/**
 * Resolves a name over DNS-over-HTTPS and refuses it when any of its addresses is private or reserved: a public name
 * that points at 127.0.0.1 or at a metadata address is refused before any request leaves. The request that follows is
 * resolved again by the runtime, which this code cannot pin.
 */
export async function resolveTarget(hostname: string, send: typeof fetch = fetch): Promise<Resolution> {
  const name = hostname.replace(/\.$/, '');
  const lookups = await Promise.all(
    [lookup(name, 'A', send), lookup(name, 'AAAA', send)].map((pending) => pending.catch(() => undefined)),
  );
  const addresses = lookups.flatMap((found) => found ?? []);
  if (addresses.length === 0) return { ok: false, failure: 'dns_failed' };
  const blocked = addresses.find(isBlockedAddress);
  return blocked === undefined ? { ok: true, addresses } : { ok: false, failure: 'blocked_address', address: blocked };
}
