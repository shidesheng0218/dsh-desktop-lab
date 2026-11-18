import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, inject } from '../index.js';

test('Host 返回配置和 no-store JSON，HEAD 不携带响应体', async () => {
  const routes = [];
  const ctx = { connection: { fetch: { register: (route) => routes.push(route) } } };
  const config = { custom: 'value' };
  apply(ctx, config);

  assert.deepEqual(inject, ['connection']);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, '/api/__PANEL_ID__');

  const get = await routes[0].fetch(new Request('http://localhost/api/__PANEL_ID__'));
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(get.headers.get('cache-control'), 'no-store');
  const body = await get.json();
  assert.deepEqual(body.config, config);
  assert.equal(typeof body.generatedAt, 'string');

  const head = await routes[0].fetch(new Request('http://localhost/api/__PANEL_ID__', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('cache-control'), 'no-store');
  assert.equal(await head.text(), '');
});
