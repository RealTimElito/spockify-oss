import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { StudioModelClient } from '../src/model.mjs';

async function provider(reply, run) {
  const server = http.createServer(reply);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('transient provider queue retries the same model call and records the recovery', async () => {
  let calls = 0;
  await provider((_request, response) => {
    calls++;
    response.writeHead(calls === 1 ? 429 : 200, { 'content-type': 'application/json' });
    response.end(calls === 1 ? '{"error":"busy"}' : '{"id":"receipt","choices":[{"message":{"content":"ready"}}]}');
  }, async baseUrl => {
    const retries = [];
    const result = await new StudioModelClient({ baseUrl, model: 'test', maxAttempts: 2 }).complete([{ role: 'user', content: 'brief' }], { onRetry: value => retries.push(value) });
    assert.equal(result.content, 'ready');
    assert.equal(result.receipt.attempts, 2);
    assert.equal(calls, 2);
    assert.equal(retries[0].category, 'provider-queue');
  });
});

test('authorization failure is terminal and does not retry', async () => {
  let calls = 0;
  await provider((_request, response) => { calls++; response.writeHead(401); response.end('denied'); }, async baseUrl => {
    await assert.rejects(new StudioModelClient({ baseUrl, model: 'test' }).complete([{ role: 'user', content: 'brief' }]), /provider-rejected; attempt 1\/3/);
    assert.equal(calls, 1);
  });
});

test('request timeout ends after a bounded number of attempts', async () => {
  let calls = 0;
  await provider((_request, response) => { calls++; setTimeout(() => { response.writeHead(200); response.end('{"choices":[{"message":{"content":"late"}}]}'); }, 50); }, async baseUrl => {
    await assert.rejects(new StudioModelClient({ baseUrl, model: 'test', timeoutMs: 5, maxAttempts: 2 }).complete([{ role: 'user', content: 'brief' }]), /request-timeout; attempt 2\/2/);
    assert.equal(calls, 2);
  });
});
