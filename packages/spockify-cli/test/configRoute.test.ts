import assert from 'node:assert/strict';
import test from 'node:test';
import { liteLlmBaseForApi } from '../src/config';

test('standard HTTPS API remains on its reverse proxy', () => {
  assert.equal(liteLlmBaseForApi('https://example.com'), 'https://example.com');
  assert.equal(liteLlmBaseForApi('https://example.com/'), 'https://example.com');
});

test('local and lab web UI ports still map to their LiteLLM ports', () => {
  assert.equal(liteLlmBaseForApi('http://127.0.0.1:3080'), 'http://127.0.0.1:4000');
  assert.equal(liteLlmBaseForApi('http://127.0.0.1:30080'), 'http://127.0.0.1:30400');
});
