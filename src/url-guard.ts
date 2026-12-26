import { isIpLiteral } from './ip-ranges.ts';

export type TargetRefusal =
  | 'not_a_url'
  | 'too_long'
  | 'scheme'
  | 'credentials'
  | 'port'
  | 'ip_literal'
  | 'hostname'
  | 'reserved_name'
  | 'own_host'
  | 'opted_out';

export type TargetCheck = { ok: true; url: URL } | { ok: false; refusal: TargetRefusal };

export interface GuardConfig {
  /** Your own hosts, which a visitor must not reach through you. A name covers its subdomains. */
  ownHosts: string[];
  /** Hosts whose owner asked not to be fetched. A name covers its subdomains. */
  optedOut: string[];
}

const MAX_LENGTH = 2048;
const PORTS: Record<string, string[]> = { 'http:': ['', '80'], 'https:': ['', '443'] };
// Names that never leave a machine or a private network, and the ones reserved for tests and documentation.
const RESERVED_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'intranet',
  'lan',
  'home',
  'corp',
  'onion',
  'test',
  'example',
  'invalid',
  'arpa',
];

const coveredBy = (hostname: string, names: string[]) =>
  names.some((name) => hostname === name || hostname.endsWith(`.${name}`));

/** Decides from the text alone whether a URL may be fetched. The addresses its name resolves to are checked after. */
export function checkTarget(input: string, config: GuardConfig): TargetCheck {
  const refuse = (refusal: TargetRefusal): TargetCheck => ({ ok: false, refusal });
  if (input.length > MAX_LENGTH) return refuse('too_long');
  if (!URL.canParse(input)) return refuse('not_a_url');

  const url = new URL(input);
  const ports = PORTS[url.protocol];
  if (!ports) return refuse('scheme');
  if (url.username !== '' || url.password !== '') return refuse('credentials');
  if (!ports.includes(url.port)) return refuse('port');

  // The parser has already turned 2130706433, 0x7f.1 and 127.1 into dotted IPv4, and lowercased the name.
  const hostname = url.hostname.replace(/\.$/, '');
  if (isIpLiteral(hostname)) return refuse('ip_literal');
  const labels = hostname.split('.');
  if (labels.length < 2 || labels.some((label) => label === '') || /^\d+$/.test(labels.at(-1)!))
    return refuse('hostname');
  if (RESERVED_SUFFIXES.includes(labels.at(-1)!)) return refuse('reserved_name');
  if (coveredBy(hostname, config.ownHosts)) return refuse('own_host');
  if (coveredBy(hostname, config.optedOut)) return refuse('opted_out');
  return { ok: true, url };
}
