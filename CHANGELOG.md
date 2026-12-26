# Changelog

## 0.1.0 (2026-12-26)

First release.

- `safeFetch`: one GET to a visitor-supplied URL, redirects followed by hand and checked at every hop, body capped and read as text only, a fixed list of response headers returned.
- `checkTarget`: http and https on their default port, no credentials, no IP literal, no reserved name, none of your own hosts.
- `resolveTarget`: A and AAAA over DNS-over-HTTPS, refused when one address is private or reserved.
- `isBlockedAddress`: private, loopback, link-local, CGNAT, multicast, reserved and documentation ranges in IPv4 and IPv6, including IPv6 forms that carry an IPv4 address.
- `answeringLayer`: the product that refused a request, when a header or a body line names it.
