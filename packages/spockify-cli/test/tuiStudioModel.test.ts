import assert from 'node:assert/strict';
import { it } from 'node:test';
import { newStudioProjectDir, studioPlanningModel } from '../src/tui/studioModel';

it('Studio in the TUI uses its qualified default when the chat picker is Auto', () => {
  assert.equal(studioPlanningModel('spockify-auto', false), 'gpt-oss-20b');
  assert.equal(studioPlanningModel('auto', false), 'gpt-oss-20b');
  assert.equal(studioPlanningModel('auto', true), 'gpt-oss:20b');
  assert.equal(studioPlanningModel('gpt-oss-120b', false), 'gpt-oss-120b');
  assert.equal(studioPlanningModel('qwen3.5:9b', true), 'qwen3.5:9b');
});

it('Studio in the TUI saves new projects under the chosen XDG data directory', () => {
  assert.equal(newStudioProjectDir('Create a Swedish decision briefing', '/tmp/studio-data', 1234, 'abcdef12-more'),
    '/tmp/studio-data/spockify/studio/1234-create-a-swedish-decision-briefi-abcdef12');
  assert.equal(newStudioProjectDir('Åtgärder', '/tmp/studio-data', 1234, '12345678-more'),
    '/tmp/studio-data/spockify/studio/1234-tg-rder-12345678');
});
