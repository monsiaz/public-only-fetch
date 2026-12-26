import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlockedAddress, isIpLiteral, parseIpv6 } from '../src/ip-ranges.ts';

const blocked = (address: string) => assert.equal(isBlockedAddress(address), true, `${address} must be blocked`);
const open = (address: string) => assert.equal(isBlockedAddress(address), false, `${address} must be allowed`);

test('IPv4: loopback, private, link-local, CGNAT, multicast, reserved and documentation ranges are blocked', () => {
  for (const address of [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '192.0.2.10',
    '198.51.100.7',
    '203.0.113.9',
    '198.18.0.1',
    '198.19.255.255',
    '192.0.0.8',
    '192.88.99.1',
  ])
    blocked(address);
});

test('IPv4: the addresses just outside each range are allowed', () => {
  for (const address of [
    '126.255.255.255',
    '128.0.0.1',
    '9.255.255.255',
    '11.0.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.167.255.255',
    '192.169.0.0',
    '169.253.255.255',
    '169.255.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '223.255.255.255',
    '198.17.255.255',
    '198.20.0.0',
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
  ])
    open(address);
});

test('IPv6: loopback, unspecified, unique local, link-local, site-local, multicast and documentation are blocked', () => {
  for (const address of [
    '::1',
    '::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'febf::1',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    '100::1',
    '[::1]',
  ])
    blocked(address);
});

test('IPv6 forms that carry an IPv4 address are judged on that address', () => {
  for (const address of [
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:c0a8:101',
    '::127.0.0.1',
    '0:0:0:0:0:ffff:7f00:1',
  ])
    blocked(address);
  open('::ffff:8.8.8.8');
  open('::ffff:808:808');
});

test('IPv6 translation and tunnel prefixes are blocked whatever they embed', () => {
  for (const address of [
    '64:ff9b::7f00:1',
    '64:ff9b::808:808',
    '2002:7f00:1::',
    '2002:a00:1::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  ])
    blocked(address);
});

test('IPv6: a public address is allowed', () => {
  for (const address of ['2606:4700:4700::1111', '2a00:1450:4007:80e::200e', '2001:4860:4860::8888']) open(address);
});

test('text that is not an address is blocked, never let through', () => {
  for (const address of [
    '',
    'example.com',
    '1.2.3',
    '1.2.3.4.5',
    '256.1.1.1',
    '1.2.3.4 ',
    ':::1',
    '1::2::3',
    'gggg::1',
    '12345::1',
  ])
    blocked(address);
});

test('an IPv6 address is read whatever its spelling', () => {
  assert.equal(parseIpv6('::1'), 1n);
  assert.equal(parseIpv6('0:0:0:0:0:0:0:1'), 1n);
  assert.equal(parseIpv6('[::1]'), 1n);
  assert.equal(parseIpv6('FE80::1'), parseIpv6('fe80:0:0:0:0:0:0:1'));
  assert.equal(parseIpv6('1:2:3:4:5:6:7'), undefined);
});

test('an IP literal is told from a name', () => {
  for (const literal of ['127.0.0.1', '8.8.8.8', '[::1]', '::1', '2606:4700::1111'])
    assert.equal(isIpLiteral(literal), true, literal);
  for (const name of ['example.com', '1.example.com', 'a.b']) assert.equal(isIpLiteral(name), false, name);
});
