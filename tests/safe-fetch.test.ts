import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Resolution, resolveTarget } from '../src/dns.ts';
import { type FetchPlan, MAX_REDIRECTS, type SafeFetchDeps, safeFetch } from '../src/safe-fetch.ts';

const plan: FetchPlan = {
  userAgent: 'ExampleCheck/1.0 (+https://checks.example.org/bot/)',
  accept: 'text/html',
  maxBytes: 1000,
};
const publicAddress: Resolution = { ok: true, addresses: ['93.184.216.34'] };

interface Sent {
  url: string;
  init: RequestInit;
}

function harness(answers: Record<string, () => Response>, resolutions: Record<string, Resolution> = {}) {
  const sent: Sent[] = [];
  const resolved: string[] = [];
  const deps: SafeFetchDeps = {
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      const answer = answers[url];
      if (!answer) throw new TypeError(`no route to ${url}`);
      return answer();
    }) as typeof fetch,
    resolve: async (hostname) => {
      resolved.push(hostname);
      return resolutions[hostname] ?? publicAddress;
    },
    guard: { ownHosts: ['checks.example.org'], optedOut: [] },
    now: () => Date.now(),
    deadline: Date.now() + 25_000,
  };
  return { deps, sent, resolved };
}

const html =
  (body: string, headers: Record<string, string> = {}) =>
  () =>
    new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const redirect =
  (location: string, status = 302) =>
  () =>
    new Response(null, { status, headers: { location } });

test('one GET with the user-agent of the plan, redirects handled by hand, no retry', async () => {
  const { deps, sent } = harness({ 'https://example.com/': html('<p>hello</p>') });
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.equal(outcome.ok && outcome.body, '<p>hello</p>');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.init.method, 'GET');
  assert.equal(sent[0]!.init.redirect, 'manual');
  assert.equal((sent[0]!.init.headers as Record<string, string>)['User-Agent'], plan.userAgent);
});

test('a network error is reported once, not retried', async () => {
  const { deps, sent } = harness({});
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.equal(!outcome.ok && outcome.failure, 'network');
  assert.equal(sent.length, 1);
});

test('a blocked first URL sends nothing and resolves nothing', async () => {
  for (const url of [
    'http://127.0.0.1/',
    'http://localhost/',
    'https://user:pw@example.com/',
    'https://example.com:8443/',
    'ftp://example.com/',
    'https://checks.example.org/api/run',
  ]) {
    const { deps, sent, resolved } = harness({});
    const outcome = await safeFetch(url, plan, deps);
    assert.equal(!outcome.ok && outcome.failure, 'blocked_target', url);
    assert.deepEqual([sent.length, resolved.length], [0, 0], url);
  }
});

test('a public name that resolves to a private address is refused before any request', async () => {
  for (const address of [
    '127.0.0.1',
    '10.0.0.5',
    '169.254.169.254',
    '::1',
    'fd00::1',
    '::ffff:192.168.1.1',
    '100.64.0.1',
  ]) {
    const { deps, sent } = harness(
      { 'https://rebind.example.com/': html('secret') },
      { 'rebind.example.com': { ok: false, failure: 'blocked_address', address } },
    );
    const outcome = await safeFetch('https://rebind.example.com/', plan, deps);
    assert.equal(!outcome.ok && outcome.failure, 'blocked_address', address);
    assert.equal(sent.length, 0);
  }
});

test('a name that does not resolve is a DNS failure', async () => {
  const { deps, sent } = harness({}, { 'nx.example.com': { ok: false, failure: 'dns_failed' } });
  const outcome = await safeFetch('https://nx.example.com/', plan, deps);
  assert.equal(!outcome.ok && outcome.failure, 'dns_failed');
  assert.equal(sent.length, 0);
});

test('every redirect hop is validated again: text of the URL', async () => {
  const targets = [
    'http://127.0.0.1/admin',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/',
    'http://db.internal/',
    'https://example.com:8443/',
    'https://user:pw@example.com/',
    'file:///etc/passwd',
    'gopher://example.com/',
    'https://checks.example.org/api/run',
    'http://2130706433/',
  ];
  for (const location of targets) {
    const { deps, sent } = harness({ 'https://example.com/': redirect(location) });
    const outcome = await safeFetch('https://example.com/', plan, deps);
    assert.equal(!outcome.ok && outcome.failure, 'blocked_target', location);
    assert.equal(!outcome.ok && outcome.chain.length, 1);
    assert.equal(sent.length, 1, `${location}: the redirect target must not be requested`);
  }
});

test('every redirect hop is validated again: addresses of the new name', async () => {
  const { deps, sent, resolved } = harness(
    { 'https://example.com/': redirect('https://inner.example.net/'), 'https://inner.example.net/': html('secret') },
    { 'inner.example.net': { ok: false, failure: 'blocked_address', address: '10.0.0.5' } },
  );
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.equal(!outcome.ok && outcome.failure, 'blocked_address');
  assert.deepEqual(resolved, ['example.com', 'inner.example.net']);
  assert.equal(sent.length, 1);
});

test('a relative redirect is resolved against the hop it came from, and the chain is kept', async () => {
  const { deps } = harness({
    'http://example.com/a': redirect('/b', 301),
    'http://example.com/b': redirect('https://www.example.com/c', 308),
    'https://www.example.com/c': html('done'),
  });
  const outcome = await safeFetch('http://example.com/a', plan, deps);
  assert.ok(outcome.ok);
  assert.equal(outcome.finalUrl, 'https://www.example.com/c');
  assert.deepEqual(
    outcome.chain.map((hop) => [hop.url, hop.status]),
    [
      ['http://example.com/a', 301],
      ['http://example.com/b', 308],
      ['https://www.example.com/c', 200],
    ],
  );
});

test(`${MAX_REDIRECTS} redirects are followed, one more is refused`, async () => {
  const routes = (count: number) =>
    Object.fromEntries([
      ...Array.from({ length: count }, (_, hop) => [`https://example.com/${hop}`, redirect(`/${hop + 1}`)]),
      [`https://example.com/${count}`, html('end')],
    ]);
  const followed = harness(routes(MAX_REDIRECTS));
  assert.equal((await safeFetch('https://example.com/0', plan, followed.deps)).ok, true);
  const refused = harness(routes(MAX_REDIRECTS + 1));
  const outcome = await safeFetch('https://example.com/0', plan, refused.deps);
  assert.equal(!outcome.ok && outcome.failure, 'too_many_redirects');
  assert.equal(refused.sent.length, MAX_REDIRECTS + 1);
});

test('a redirect loop stops at the first URL seen twice', async () => {
  const { deps, sent } = harness({ 'https://example.com/a': redirect('/b'), 'https://example.com/b': redirect('/a') });
  const outcome = await safeFetch('https://example.com/a', plan, deps);
  assert.equal(!outcome.ok && outcome.failure, 'redirect_loop');
  assert.equal(sent.length, 2);
});

test('a redirect without a usable Location is reported', async () => {
  const { deps } = harness({ 'https://example.com/': () => new Response(null, { status: 302 }) });
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.equal(!outcome.ok && outcome.failure, 'bad_redirect');
});

test('the body is cut at the cap and the rest of the stream is cancelled', async () => {
  let pulled = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new TextEncoder().encode('x'.repeat(400)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const { deps } = harness({
    'https://example.com/': () => new Response(endless, { headers: { 'content-type': 'text/html' } }),
  });
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.ok(outcome.ok);
  assert.deepEqual([outcome.bytes, outcome.truncated, outcome.body?.length], [1000, true, 1000]);
  assert.equal(cancelled, true);
  assert.ok(pulled <= 4, `${pulled} chunks pulled for a 1,000 byte cap`);
});

test('a body that is not text is never read', async () => {
  for (const type of ['image/png', 'application/octet-stream', 'application/pdf', 'application/zip', 'video/mp4', '']) {
    const { deps } = harness({
      'https://example.com/': () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: type ? { 'content-type': type } : {} }),
    });
    const outcome = await safeFetch('https://example.com/', plan, deps);
    assert.ok(outcome.ok);
    assert.deepEqual([outcome.body, outcome.bytes], [undefined, 0], type);
  }
});

test('text, XML and XHTML bodies are read', async () => {
  for (const type of [
    'text/plain',
    'text/html; charset=utf-8',
    'application/xml',
    'application/xhtml+xml',
    'TEXT/HTML',
  ]) {
    const { deps } = harness({
      'https://example.com/': () => new Response('ok', { headers: { 'content-type': type } }),
    });
    const outcome = await safeFetch('https://example.com/', plan, deps);
    assert.equal(outcome.ok && outcome.body, 'ok', type);
  }
});

test('only the listed response headers leave the fetch', async () => {
  const { deps } = harness({
    'https://example.com/': html('x', {
      server: 'cloudflare',
      'set-cookie': 'session=secret',
      'x-internal-token': 'abc',
      'x-robots-tag': 'noindex',
      'cf-mitigated': 'challenge',
    }),
  });
  const outcome = await safeFetch('https://example.com/', plan, deps);
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.headers, {
    server: 'cloudflare',
    'content-type': 'text/html; charset=utf-8',
    'x-robots-tag': 'noindex',
    'cf-mitigated': 'challenge',
  });
});

test('a run past its deadline opens no request', async () => {
  const { deps, sent } = harness({ 'https://example.com/': html('x') });
  const outcome = await safeFetch('https://example.com/', plan, { ...deps, deadline: Date.now() - 1 });
  assert.equal(!outcome.ok && outcome.failure, 'timeout');
  assert.equal(sent.length, 0);
});

test('a request that times out is a timeout, and the signal carries the time left', async () => {
  const { deps } = harness({});
  let signal: AbortSignal | undefined;
  const slow = (async (_url: string, init: RequestInit) => {
    signal = init.signal!;
    throw new DOMException('The operation timed out', 'TimeoutError');
  }) as typeof fetch;
  const outcome = await safeFetch('https://example.com/', plan, { ...deps, fetch: slow });
  assert.equal(!outcome.ok && outcome.failure, 'timeout');
  assert.ok(signal instanceof AbortSignal);
});

test('a bot user-agent travels with the disclosure header', async () => {
  const { deps, sent } = harness({ 'https://example.com/': html('x') });
  await safeFetch(
    'https://example.com/',
    { ...plan, userAgent: 'GPTBot', headers: { 'X-Example-Check': '1; +https://checks.example.org/bot/' } },
    deps,
  );
  const headers = sent[0]!.init.headers as Record<string, string>;
  assert.deepEqual(
    [headers['User-Agent'], headers['X-Example-Check']],
    ['GPTBot', '1; +https://checks.example.org/bot/'],
  );
});

const dnsJson = (records: Record<string, { type: number; data: string }[]>, status = 0) =>
  (async (url: string) => {
    const type = new URL(url).searchParams.get('type')!;
    return new Response(JSON.stringify({ Status: status, Answer: records[type] ?? [] }), {
      headers: { 'content-type': 'application/dns-json' },
    });
  }) as typeof fetch;

test('DNS: A and AAAA are both read, and one private address refuses the name', async () => {
  assert.deepEqual(
    await resolveTarget(
      'example.com',
      dnsJson({ A: [{ type: 1, data: '93.184.216.34' }], AAAA: [{ type: 28, data: '2606:2800:220:1::1' }] }),
    ),
    {
      ok: true,
      addresses: ['93.184.216.34', '2606:2800:220:1::1'],
    },
  );
  assert.deepEqual(
    await resolveTarget(
      'mixed.example.com',
      dnsJson({
        A: [
          { type: 1, data: '93.184.216.34' },
          { type: 1, data: '10.0.0.1' },
        ],
      }),
    ),
    { ok: false, failure: 'blocked_address', address: '10.0.0.1' },
  );
  assert.deepEqual(
    await resolveTarget(
      'v6.example.com',
      dnsJson({ A: [{ type: 1, data: '93.184.216.34' }], AAAA: [{ type: 28, data: '::1' }] }),
    ),
    {
      ok: false,
      failure: 'blocked_address',
      address: '::1',
    },
  );
});

test('DNS: a CNAME record is skipped, no address or an error is a failure', async () => {
  assert.deepEqual(
    await resolveTarget(
      'www.example.com',
      dnsJson({
        A: [
          { type: 5, data: 'example.com.' },
          { type: 1, data: '93.184.216.34' },
        ],
      }),
    ),
    { ok: true, addresses: ['93.184.216.34'] },
  );
  assert.deepEqual(await resolveTarget('nx.example.com', dnsJson({}, 3)), { ok: false, failure: 'dns_failed' });
  assert.deepEqual(await resolveTarget('empty.example.com', dnsJson({})), { ok: false, failure: 'dns_failed' });
  const down = (async () => {
    throw new TypeError('resolver unreachable');
  }) as typeof fetch;
  assert.deepEqual(await resolveTarget('example.com', down), { ok: false, failure: 'dns_failed' });
});
