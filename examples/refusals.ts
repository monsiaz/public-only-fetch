import { type FetchOutcome, type Resolution, safeFetch } from '../src/index.ts';

// A stand-in for the network, so that the example prints the same thing everywhere.
const pages: Record<string, () => Response> = {
  'https://www.example.com/': () => new Response('<h1>Hello</h1>', { headers: { 'content-type': 'text/html' } }),
  'https://example.com/': () => new Response(null, { status: 301, headers: { location: 'https://www.example.com/' } }),
  'https://short.example.net/x': () =>
    new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
  'https://short.example.net/y': () =>
    new Response(null, { status: 302, headers: { location: 'https://rebind.example.net/' } }),
  'https://files.example.com/big.txt': () =>
    new Response('x'.repeat(5000), { headers: { 'content-type': 'text/plain' } }),
  'https://files.example.com/photo.jpg': () =>
    new Response(new Uint8Array(5000), { headers: { 'content-type': 'image/jpeg' } }),
};
const addresses: Record<string, Resolution> = {
  'rebind.example.net': { ok: false, failure: 'blocked_address', address: '127.0.0.1' },
};
let requests = 0;

const fetchPage = (url: string): Promise<FetchOutcome> =>
  safeFetch(
    url,
    { userAgent: 'ExampleCheck/1.0', accept: 'text/html, text/plain', maxBytes: 1000 },
    {
      fetch: (async (input: string) => {
        requests++;
        return pages[input]?.() ?? Response.error();
      }) as typeof fetch,
      resolve: async (hostname) => addresses[hostname] ?? { ok: true, addresses: ['93.184.216.34'] },
      guard: { ownHosts: ['checks.example.org'], optedOut: ['optout.example.org'] },
      now: Date.now,
      deadline: Date.now() + 25_000,
    },
  );

const urls = [
  'https://example.com/',
  'http://127.0.0.1/admin',
  'http://2130706433/',
  'http://metadata.google.internal/computeMetadata/v1/',
  'https://user:secret@example.com/',
  'https://checks.example.org/api/run',
  'https://www.optout.example.org/page',
  'https://rebind.example.net/',
  'https://short.example.net/x',
  'https://short.example.net/y',
  'https://files.example.com/big.txt',
  'https://files.example.com/photo.jpg',
];

for (const url of urls) {
  const before = requests;
  const outcome = await fetchPage(url);
  const sent = `${requests - before} sent`;
  if (outcome.ok) {
    const body =
      outcome.body === undefined ? 'body not read' : `${outcome.bytes} bytes${outcome.truncated ? ', cut' : ''}`;
    console.log(`${url}\n  ${outcome.status} ${outcome.finalUrl}, ${outcome.contentType}, ${body}, ${sent}`);
  } else {
    const why = outcome.refusal ? `${outcome.failure} (${outcome.refusal})` : outcome.failure;
    console.log(`${url}\n  ${why}${outcome.at === url ? '' : ` at ${outcome.at}`}, ${sent}`);
  }
}
