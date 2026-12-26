import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTarget, type TargetRefusal } from '../src/url-guard.ts';

const config = { ownHosts: ['checks.example.org', 'admin.example.org'], optedOut: ['optout.example.org'] };
const refused = (url: string, refusal: TargetRefusal) =>
  assert.deepEqual(checkTarget(url, config), { ok: false, refusal }, url);
const accepted = (url: string) => assert.equal(checkTarget(url, config).ok, true, url);

test('http and https only', () => {
  for (const url of [
    'ftp://example.com/',
    'file:///etc/passwd',
    'gopher://example.com/',
    'javascript:alert(1)',
    'data:text/html,x',
    'ws://example.com/',
    'blob:https://example.com/x',
  ])
    refused(url, 'scheme');
  accepted('http://example.com/');
  accepted('https://example.com/a?b=c#d');
});

test('what is not a URL is refused', () => {
  for (const url of ['', 'example.com', '//example.com', 'http://', 'https://exa mple.com/']) refused(url, 'not_a_url');
});

test('the default port of the scheme only: 80 for http, 443 for https', () => {
  for (const url of [
    'http://example.com:8080/',
    'https://example.com:8443/',
    'http://example.com:22/',
    'http://example.com:6379/',
    'https://example.com:3000/',
    'http://example.com:443/',
    'https://example.com:80/',
  ])
    refused(url, 'port');
  for (const url of ['http://example.com:80/', 'https://example.com:443/', 'https://example.com/']) accepted(url);
});

test('no credentials in the URL', () => {
  for (const url of [
    'https://user:pass@example.com/',
    'https://user@example.com/',
    'https://:pass@example.com/',
    'https://example.com@evil.example.net/',
  ])
    refused(url, 'credentials');
});

test('IP literals are refused in every spelling', () => {
  for (const url of [
    'http://127.0.0.1/',
    'http://8.8.8.8/',
    'http://169.254.169.254/latest/meta-data/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://0x7f.1/',
    'http://0/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fe80::1]/',
    'http://[2606:4700:4700::1111]/',
  ])
    refused(url, 'ip_literal');
});

test('a hostname needs a dot and a name as its last label', () => {
  for (const url of ['http://intranet/', 'http://a/', 'http://example..com/']) refused(url, 'hostname');
});

test('names of a machine or a private network are refused', () => {
  refused('http://localhost/', 'hostname');
  for (const url of [
    'http://app.localhost/',
    'http://printer.local/',
    'http://db.internal/',
    'http://metadata.google.internal/',
    'http://x.onion/',
    'http://router.lan/',
    'http://a.test/',
    'http://a.example/',
    'http://1.0.0.127.in-addr.arpa/',
    'http://LOCALHOST.localhost/',
    'http://db.internal./',
  ])
    refused(url, 'reserved_name');
});

test('your own hosts and opted-out hosts are refused, with their subdomains', () => {
  refused('https://checks.example.org/api/run', 'own_host');
  refused('https://CHECKS.example.org/', 'own_host');
  refused('https://x.admin.example.org/', 'own_host');
  refused('https://optout.example.org/', 'opted_out');
  refused('https://www.optout.example.org/page', 'opted_out');
  accepted('https://example.org/');
  accepted('https://notoptout.example.org/');
});

test('a URL over 2,048 characters is refused', () => {
  refused(`https://example.com/${'a'.repeat(2048)}`, 'too_long');
});

test('internationalised and trailing-dot names are accepted in their ASCII form', () => {
  const check = checkTarget('https://Exämple.com./', config);
  assert.equal(check.ok && check.url.hostname, 'xn--exmple-cua.com.');
});
