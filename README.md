<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg">
  <img src="assets/header-light.svg" alt="public-only-fetch" width="880">
</picture>

# public-only-fetch

`public-only-fetch` is a `fetch` for the URL a visitor typed in your form. It requests public http and https hosts only, checks every redirect target as it checked the first URL, reads text bodies up to a cap and returns the redirect chain with the answer. It runs on Cloudflare Workers and on Node, with the platform `fetch` and nothing else.

A service that fetches a URL on behalf of a visitor can be pointed at `http://169.254.169.254/`, at `localhost`, at its own admin host, or at a public page that redirects to one of them. This library refuses those before a request leaves, and reports the refusal as data instead of throwing.

It is the fetch layer of the checks of [tools.azcode.tech](https://tools.azcode.tech).

## Input and output

Input: a URL, a plan (user agent, `Accept`, byte cap, extra headers) and five dependencies you pass in: `fetch`, a resolver, your own hosts, a clock and a deadline. Output: a `FetchOutcome`, never an exception for a refused or failed request.

```ts
type FetchOutcome =
  | { ok: true; requestedUrl; finalUrl; chain; status; headers; contentType; body?; bytes; truncated; bom; validUtf8; ttfbMs; totalMs }
  | { ok: false; requestedUrl; chain; failure; at; refusal? };
```

| `failure` | When |
|---|---|
| `blocked_target` | The URL, or a redirect target, is refused from its text. `refusal` says why: `not_a_url`, `too_long`, `scheme`, `credentials`, `port`, `ip_literal`, `hostname`, `reserved_name`, `own_host`, `opted_out`. |
| `blocked_address` | The name resolves to a private or reserved address. |
| `dns_failed` | The name has no A or AAAA record, or the resolver did not answer. |
| `too_many_redirects` | More than 5 redirects. |
| `redirect_loop` | A URL came back a second time in the chain. |
| `bad_redirect` | A redirect without a usable `Location`. |
| `timeout` | No answer in 10 seconds, or the deadline passed. |
| `network` | The connection failed. |

`at` is the URL the failure happened on: the first one or a redirect target. `chain` keeps every hop with its status and `Location`.

`checkTarget`, `resolveTarget` and `isBlockedAddress` are exported for when you need one check only. `answeringLayer({ headers, bodyStart })` names the product that refused a request (Cloudflare, DataDome, Vercel, Sucuri, Imperva, Akamai) when a header or a body line gives it away.

## Stack and requirements

- Cloudflare Workers, or Node 20 or later. Node 22.6 or later for the tests
- TypeScript, no runtime dependency
- A `fetch` that returns the 3xx response itself under `redirect: 'manual'`. Workers and Node do, browsers do not.
- The package is not on the npm registry, so npm takes it from GitHub and compiles it on install.

## Run

```sh
npm install github:monsiaz/public-only-fetch
```

```ts
import { resolveTarget, safeFetch } from 'public-only-fetch';

const outcome = await safeFetch(
  visitorUrl,
  { userAgent: 'ExampleCheck/1.0 (+https://checks.example.org/bot/)', accept: 'text/html', maxBytes: 1_000_000 },
  {
    fetch,
    resolve: resolveTarget,
    guard: { ownHosts: ['checks.example.org'], optedOut: [] },
    now: Date.now,
    deadline: Date.now() + 25_000,
  },
);

if (outcome.ok) outcome.body;   // text, at most 1,000,000 bytes
else outcome.failure;           // 'blocked_target', 'blocked_address', ...
```

`ownHosts` are yours: the service itself, its back office. `optedOut` are hosts whose owner asked not to be fetched. In both lists a name covers its subdomains. `deadline` is shared by the requests of one run, so a slow chain cannot outlive your handler.

### Development

```sh
npm ci
npm test          # node:test, Node 22.6 or later
npm run lint && npm run typecheck
```

## Result

`examples/refusals.ts` runs twelve URLs through `safeFetch` against a stand-in for the network, and counts the requests that left.

```sh
git clone https://github.com/monsiaz/public-only-fetch && cd public-only-fetch
npm ci
```

```console
$ node --experimental-strip-types --disable-warning=ExperimentalWarning examples/refusals.ts
https://example.com/
  200 https://www.example.com/, text/html, 14 bytes, 2 sent
http://127.0.0.1/admin
  blocked_target (ip_literal), 0 sent
http://2130706433/
  blocked_target (ip_literal), 0 sent
http://metadata.google.internal/computeMetadata/v1/
  blocked_target (reserved_name), 0 sent
https://user:secret@example.com/
  blocked_target (credentials), 0 sent
https://checks.example.org/api/run
  blocked_target (own_host), 0 sent
https://www.optout.example.org/page
  blocked_target (opted_out), 0 sent
https://rebind.example.net/
  blocked_address, 0 sent
https://short.example.net/x
  blocked_target (ip_literal) at http://169.254.169.254/latest/meta-data/, 1 sent
https://short.example.net/y
  blocked_address at https://rebind.example.net/, 1 sent
https://files.example.com/big.txt
  200 https://files.example.com/big.txt, text/plain, 1000 bytes, cut, 1 sent
https://files.example.com/photo.jpg
  200 https://files.example.com/photo.jpg, image/jpeg, body not read, 1 sent
```

Seven URLs are refused with nothing sent. The two short links each cost one request: the redirect is read, its target is refused, and the target is never requested. The text file is cut at the cap of 1,000 bytes set by the example and the rest of the stream is cancelled; the image is left on the wire.

### How it decides

**The text of the URL.** At most 2,048 characters. `http:` or `https:` on the default port of the scheme. No user name or password. No IP literal in any spelling: the URL parser has already turned `2130706433`, `0x7f.1` and `127.1` into dotted IPv4 by then. A hostname with a dot, whose last label is a name and not one of `localhost`, `local`, `internal`, `intranet`, `lan`, `home`, `corp`, `onion`, `test`, `example`, `invalid`, `arpa`. Not one of your own hosts, not an opted-out host.

**The addresses.** `resolveTarget` asks `cloudflare-dns.com` for the A and AAAA records over HTTPS. One private or reserved address among them refuses the name. Blocked in IPv4: `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`. In IPv6: unspecified, loopback, unique local, link-local, site-local, multicast, documentation, discard-only, and the 6to4, Teredo and NAT64 prefixes. An IPv4-mapped address is judged as the IPv4 address it carries. Text that is not an address is blocked.

**The request.** One GET with `redirect: 'manual'`, no retry. On a 301, 302, 303, 307 or 308 the `Location` is resolved against the hop it came from and goes through both checks again, up to 5 redirects.

**The body.** Read only when the content type is `text/*`, `application/xml` or `application/xhtml+xml`, up to `maxBytes` after decompression. Past the cap the stream is cancelled.

**The headers.** 25 response headers leave the fetch, each cut at 500 characters: those a crawler reads (`content-type`, `x-robots-tag`, `link`, `location`, `retry-after`, `cache-control`) and those that name what answered (`server`, `via`, `cf-mitigated`, `x-datadome`). `set-cookie` and any header outside the list stay behind. `SHOWN_HEADERS` is the list.

## Limits

The name is resolved once for the check and again by the runtime for the request, and this code cannot pin the second answer. A DNS server that answers a public address first and a private one next gets past the address check. On Workers the request leaves from Cloudflare's network, not from yours; on Node inside a private network, add an egress rule or use a client that pins the address.

It is strict on purpose: GET only, default ports only, no IP literal even a public one, text bodies only, a fixed list of headers. The 10 seconds, the 5 redirects and the resolver are constants in 0.1.0. `example.com` is fetched, a name under the reserved `.example` or `.test` is not.

### What else exists

Read on 26 December 2026.

| Tool | What it does | Where it stops |
|---|---|---|
| [vercel-labs/guarded-fetch](https://github.com/vercel-labs/guarded-fetch) | A drop-in `fetch` for untrusted URLs that also covers DNS rebinding, on top of undici. | Its README gives Node 20.19 or later and two runtime dependencies. |
| [request-filtering-agent](https://github.com/azu/request-filtering-agent) | An `http.Agent` that refuses private and reserved addresses at connection time. | Its README warns that the built-in `fetch` of Node does not take an `http.Agent`. |

On Node, `guarded-fetch` protects more than this library does, because it controls the connection. `public-only-fetch` is for a Worker, where the platform `fetch` is the only way out, and for a caller that wants the refusal and the redirect chain as a value to show.

## Licence

MIT, see `LICENSE`. [Simon Azoulay](https://azcode.tech).
