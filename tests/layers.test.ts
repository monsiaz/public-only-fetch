import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answeringLayer } from '../src/layers.ts';

test('a header set by the product names it', () => {
  assert.deepEqual(answeringLayer({ headers: { server: 'cloudflare', 'cf-mitigated': 'challenge' }, bodyStart: '' }), {
    product: 'Cloudflare',
    signal: 'cf-mitigated: challenge',
  });
  assert.deepEqual(answeringLayer({ headers: { server: 'DataDome', 'x-datadome': 'protected' }, bodyStart: '' }), {
    product: 'DataDome',
    signal: 'x-datadome: protected',
  });
  assert.equal(answeringLayer({ headers: { 'x-vercel-mitigated': 'challenge' }, bodyStart: '' }).product, 'Vercel');
  assert.equal(answeringLayer({ headers: { 'x-sucuri-id': '14001' }, bodyStart: '' }).product, 'Sucuri');
  assert.equal(answeringLayer({ headers: { 'x-iinfo': '5-1-0 0NNN' }, bodyStart: '' }).product, 'Imperva');
});

test('a body line counts only with the matching server header', () => {
  assert.equal(
    answeringLayer({ headers: { server: 'cloudflare' }, bodyStart: '<title>Just a moment...</title>' }).product,
    'Cloudflare',
  );
  assert.equal(
    answeringLayer({ headers: { server: 'nginx' }, bodyStart: '<title>Just a moment...</title>' }).product,
    undefined,
  );
  assert.equal(
    answeringLayer({
      headers: { server: 'AkamaiGHost' },
      bodyStart: 'Access Denied. Reference #18.2d351ab8.1700000000.1a2b3c',
    }).product,
    'Akamai',
  );
});

test('with no signature the server header is reported and no product is named', () => {
  assert.deepEqual(answeringLayer({ headers: { server: 'Varnish' }, bodyStart: '<html>' }), {
    signal: 'server: Varnish',
  });
  assert.deepEqual(answeringLayer({ headers: {}, bodyStart: '' }), {});
});
