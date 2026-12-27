import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverBaseUrl, resolveStackApiBackend } from '../src/discover';
import { DEFAULT_BASE_URL } from '../src/config';

test('compatible providers without LiteLLM health use standard OpenAI paths', async () => {
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('Not found', { status: 404 });
    assert.equal(await resolveStackApiBackend('http://127.0.0.1:11434'), 'litellm');
    assert.equal(await resolveStackApiBackend('http://127.0.0.1:8080'), 'litellm');
  } finally { globalThis.fetch = previous; }
});

test('positive Open WebUI configuration retains its own API route', async () => {
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async url => String(url).endsWith('/api/config')
      ? Response.json({ status: true, version: 'fixture', features: {} })
      : new Response('Not found', { status: 404 });
    assert.equal(await resolveStackApiBackend('http://127.0.0.1:3080'), 'owui');
  } finally { globalThis.fetch = previous; }
});

test('new-user fallback remains loopback', () => {
  assert.equal(new URL(DEFAULT_BASE_URL).hostname, '127.0.0.1');
});

test('explicit and saved provider roots remain intentional choices', async () => {
  const old = { ...process.env };
  try {
    delete process.env.SPOCKIFY_BASE_URL; delete process.env.WEBUI_URL;
    assert.equal(await discoverBaseUrl('http://127.0.0.1:3080','https://saved.example'), 'http://127.0.0.1:3080');
    assert.equal(await discoverBaseUrl(undefined,'https://saved.example'), 'https://saved.example');
  } finally { Object.assign(process.env, old); }
});
