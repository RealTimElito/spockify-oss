import assert from 'node:assert/strict';
import { it } from 'node:test';
import { studioPlanningModel } from '../src/tui/studioModel';

it('Studio in the TUI uses its qualified default when the chat picker is Auto', () => {
  assert.equal(studioPlanningModel('spockify-auto', false), 'gpt-oss-20b');
  assert.equal(studioPlanningModel('auto', false), 'gpt-oss-20b');
  assert.equal(studioPlanningModel('auto', true), 'gpt-oss:20b');
  assert.equal(studioPlanningModel('gpt-oss-120b', false), 'gpt-oss-120b');
  assert.equal(studioPlanningModel('qwen3.5:9b', true), 'qwen3.5:9b');
});
