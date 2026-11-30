import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { NextRequest } from 'next/server.js';

let source = stripTypeScriptTypes(await readFile(new URL('../src/lib/crm-proxy.ts', import.meta.url), 'utf8'), { mode: 'transform' });
source = source.replace("'next/server'", JSON.stringify(import.meta.resolve('next/server.js')));
source = source.replace("import { backendFetch } from '@/lib/backend';", 'const backendFetch = (...args) => globalThis.profileUpstream(...args);');
const { handle } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const id = '11111111-1111-4111-8111-111111111111';
const calls = [];
globalThis.profileUpstream = async (path, init) => {
  calls.push({ path, init });
  return Response.json({ items: [], total: 0, page: 2, pageSize: 10 });
};
try {
  for (const suffix of ['notes?page=2&pageSize=10', 'history?page=2&pageSize=10&excludeNotes=true']) {
    const path = `leads/${id}/${suffix}`;
    const context = { params: Promise.resolve({ path: path.split('?')[0].split('/') }) };
    const request = (cookie) => new NextRequest(`http://localhost:3000/api/crm/${path}`, {
      headers: cookie ? { cookie } : {}
    });
    const before = calls.length;
    assert.equal((await handle(request(''), context)).status, 401);
    assert.equal(calls.length, before);
    const response = await handle(request('ip_access=synthetic-token'), context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(calls.at(-1).path, `/crm/${path}`);
    assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer synthetic-token');
  }
  console.log('PASS: notes/history proxy, independent pagination, note filter, authenticated forwarding and private responses');
} finally {
  delete globalThis.profileUpstream;
}
