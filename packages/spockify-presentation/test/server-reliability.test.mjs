import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStudioServer } from '../src/server.mjs';

test('authenticated cancellation is terminal and a retry keeps the original brief in a new version', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-cancel-'));
  const brief = 'Create a four-slide presentation about a city service pilot for executive leadership.';
  const model = { complete: (_messages, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled by user')), { once: true });
  }) };
  const server = createStudioServer({ dataDir, token: 'test-token', model, visionModel: model });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { 'x-studio-token': 'test-token', 'x-studio-user-id': 'owner', 'content-type': 'application/json' };
  const request = async (endpoint, method = 'GET', body) => {
    const response = await fetch(base + endpoint, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  const wait = async (id, status) => {
    for (let i = 0; i < 50; i++) {
      const current = await request(`/jobs/${id}`);
      if (current.data.status === status) return current.data;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Studio job did not reach ${status}`);
  };
  try {
    const created = await request('/jobs', 'POST', { brief });
    assert.equal(created.status, 202);
    const id = created.data.id;
    assert.equal((await request(`/jobs/${id}/cancel`, 'POST')).status, 202);
    assert.equal((await wait(id, 'cancelled')).version, 1);
    const retried = await request(`/jobs/${id}/retry`, 'POST');
    assert.equal(retried.status, 202);
    assert.equal(retried.data.version, 2);
    assert.equal((await request(`/jobs/${id}/cancel`, 'POST')).status, 202);
    await wait(id, 'cancelled');
    const project = JSON.parse(fs.readFileSync(path.join(dataDir, id, 'project.json'), 'utf8'));
    assert.equal(project.brief, brief);
    assert.deepEqual(project.versions.map(version => version.status), ['cancelled', 'cancelled']);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
