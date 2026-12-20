import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { resolveApiKey, saveCredentials } from '../src/config';

it('uses the shell master key only for local destinations', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spockify-cli-key-scope-'));
  const old = { ...process.env };
  try {
    process.env.XDG_CONFIG_HOME = tmp;
    delete process.env.SPOCKIFY_API_KEY;
    delete process.env.SPOCKIFY_LAB_TWIN;
    delete process.env.SPOCKIFY_LAB_HOST;
    process.env.LITELLM_MASTER_KEY = 'synthetic-master-token';

    const cases: Array<[string, string | undefined, string | undefined, string | undefined, boolean]> = [
      ['remote with twin flag', 'https://example.invalid', '1', undefined, false],
      ['public with lab host', 'https://spockify.eu', undefined, 'labhost.local', false],
      ['public IPv4', 'https://8.8.8.8', '1', undefined, false],
      ['public IPv6', 'https://[2001:4860:4860::8888]', '1', undefined, false],
      ['loopback', 'http://127.0.0.1:4000', '1', undefined, true],
      ['IPv6 loopback', 'http://[::1]:4000', undefined, undefined, true],
      ['10/8', 'http://10.0.0.1:4000', undefined, undefined, true],
      ['172.16/12 lower', 'http://172.16.0.1:4000', undefined, undefined, true],
      ['172.16/12 upper', 'http://172.31.255.254:4000', undefined, undefined, true],
      ['below 172.16/12', 'http://172.15.255.254:4000', undefined, undefined, false],
      ['above 172.16/12', 'http://172.32.0.1:4000', undefined, undefined, false],
      ['192.168/16', 'http://192.168.20.21:30400', undefined, undefined, true],
      ['outside 192.168/16', 'http://192.169.0.1:4000', undefined, undefined, false],
      ['exact mDNS lab host', 'http://labhost.local:30400', undefined, 'labhost.local', true],
      ['unrelated mDNS lab host', 'http://other.local:30400', undefined, 'labhost.local', false],
      ['credentialed local URL', 'http://user:pass@127.0.0.1:4000', undefined, undefined, false],
      ['malformed URL', 'http://[', '1', undefined, false],
      ['non-HTTP URL', 'ftp://127.0.0.1', undefined, undefined, false],
      ['missing URL', undefined, '1', undefined, false],
    ];
    for (const [name, url, twin, labHost, allow] of cases) {
      if (twin) process.env.SPOCKIFY_LAB_TWIN = twin;
      else delete process.env.SPOCKIFY_LAB_TWIN;
      if (labHost) process.env.SPOCKIFY_LAB_HOST = labHost;
      else delete process.env.SPOCKIFY_LAB_HOST;
      const actual = resolveApiKey(undefined, url);
      assert.ok(actual === (allow ? 'synthetic-master-token' : undefined), name);
    }

    assert.ok(resolveApiKey('synthetic-explicit-token', 'https://example.invalid') === 'synthetic-explicit-token');
    process.env.SPOCKIFY_API_KEY = 'synthetic-api-token';
    assert.ok(resolveApiKey(undefined, 'https://example.invalid') === 'synthetic-api-token');
    delete process.env.SPOCKIFY_API_KEY;
    delete process.env.LITELLM_MASTER_KEY;
    saveCredentials({ accessToken: 'synthetic-saved-token', baseUrl: 'http://127.0.0.1:3080', updatedAt: '2026-12-20T00:00:00Z' });
    assert.ok(resolveApiKey(undefined, 'http://127.0.0.1:4000') === 'synthetic-saved-token', 'saved same-stack');
    assert.ok(resolveApiKey(undefined, 'https://example.invalid') === undefined, 'saved cross-stack');
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
