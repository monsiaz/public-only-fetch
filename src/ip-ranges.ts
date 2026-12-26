// Addresses a visitor-supplied host must never resolve to: loopback, private, link-local, CGNAT, multicast, reserved
// and documentation ranges, in IPv4, IPv6 and the forms that carry an IPv4 address inside an IPv6 one.
const BLOCKED_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

// Unique local, link-local, multicast, documentation, discard-only, and the translation prefixes that embed an IPv4
// address (6to4, Teredo, NAT64): those are checked again as IPv4 where the embedding is plain.
const BLOCKED_V6: [string, number][] = [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];

function parseIpv4(address: string): number | undefined {
  const parts = address.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return undefined;
  return parts.reduce((value, part) => value * 256 + Number(part), 0);
}

/** The 128 bits of an IPv6 address, zone id dropped; undefined when the text is not one. */
export function parseIpv6(address: string): bigint | undefined {
  let text = address
    .replace(/^\[|\]$/g, '')
    .split('%')[0]!
    .toLowerCase();
  const embedded = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (embedded) {
    const v4 = parseIpv4(embedded[2]!);
    if (v4 === undefined) return undefined;
    text = `${embedded[1]}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const groupsOf = (half: string) => (half === '' ? [] : half.split(':'));
  const head = groupsOf(halves[0]!);
  const tail = halves.length === 2 ? groupsOf(halves[1]!) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return undefined;
  return groups.reduce((value, group) => (value << 16n) | BigInt(parseInt(group, 16)), 0n);
}

const inV4 = (value: number, [base, bits]: [string, number]) => {
  const size = 2 ** (32 - bits);
  return Math.floor(value / size) === Math.floor(parseIpv4(base)! / size);
};

const inV6 = (value: bigint, [base, bits]: [string, number]) =>
  value >> BigInt(128 - bits) === parseIpv6(base)! >> BigInt(128 - bits);

const V4_MAPPED = 0xffffn;

/** True for an address a fetch must not reach, and for any text that is not an address at all. */
export function isBlockedAddress(address: string): boolean {
  const v4 = parseIpv4(address);
  if (v4 !== undefined) return BLOCKED_V4.some((range) => inV4(v4, range));

  const v6 = parseIpv6(address);
  if (v6 === undefined) return true;
  // ::ffff:a.b.c.d and the deprecated ::a.b.c.d are the IPv4 address itself.
  const upper = v6 >> 32n;
  if (upper === V4_MAPPED || (upper === 0n && v6 > 1n)) {
    const low = Number(v6 & 0xffffffffn);
    return BLOCKED_V4.some((range) => inV4(low, range));
  }
  return BLOCKED_V6.some((range) => inV6(v6, range));
}

export const isIpLiteral = (hostname: string): boolean =>
  parseIpv4(hostname) !== undefined || hostname.startsWith('[') || parseIpv6(hostname) !== undefined;
