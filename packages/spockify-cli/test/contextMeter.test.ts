import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactAtTokensFor, contextMeterFor, formatContextLeft } from '../src/contextMeter';

test('context planning budget is validated and leaves a reply reserve', () => {
  const previous = process.env.SPOCKIFY_CONTEXT_WINDOW;
  try {
    delete process.env.SPOCKIFY_CONTEXT_WINDOW;
    assert.equal(compactAtTokensFor('custom-model'), 24000);
    process.env.SPOCKIFY_CONTEXT_WINDOW = '8192';
    assert.equal(compactAtTokensFor('custom-model'), 4096);
    const meter = contextMeterFor('custom-model', [{ role: 'assistant', tool_calls: [{ arguments: 'x'.repeat(8000) }] }]);
    assert.ok(meter.used > 2000);
    assert.equal(meter.window, 8192);
    assert.match(meter.label, /planning estimate/);
    for (const bad of ['0', 'NaN', '8192.5', 'Infinity', '16777217']) {
      process.env.SPOCKIFY_CONTEXT_WINDOW = bad;
      assert.throws(() => compactAtTokensFor('custom-model'), /SPOCKIFY_CONTEXT_WINDOW/);
    }
  } finally {
    if (previous === undefined) delete process.env.SPOCKIFY_CONTEXT_WINDOW;
    else process.env.SPOCKIFY_CONTEXT_WINDOW = previous;
  }
});

test('context pressure never reports negative remaining capacity', () => {
  assert.match(formatContextLeft({ used: 40000, window: 32768 }), /0 left/);
});
