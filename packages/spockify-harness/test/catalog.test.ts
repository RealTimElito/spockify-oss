import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CODING_CATALOG_V1,
  filterToCodingPins,
  codingPickerItems,
  formatLabModelMissingError,
  formatSessionPin,
  isLabCatalogId,
  isLlamaServerCatalogId,
  isProdCodingPin,
  isPublicProdHost,
  isSelectableCodingId,
  isWriteTool,
  matchLabUpstreamId,
  modelAcceptsThinkFlag,
  pickSkillsByName,
  pinModelAfterWrite,
  promoteLabModelHint,
  promotedCodingIds,
  resolveUpstreamModelId,
  thinkingRequestFields,
  unpublishedLabModels,
} from '../src/index';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('coding catalog v1', () => {
  it('JSON matches TS; Auto pins stay 20b/120b and Qwen 3.8 is explicit prod', () => {
    const jsonPath = path.join(ROOT, 'catalog/coding-models.v1.json');
    const file = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as typeof CODING_CATALOG_V1;
    assert.deepEqual(file, CODING_CATALOG_V1);
    assert.deepEqual(promotedCodingIds().sort(), [
      'gpt-oss-120b',
      'gpt-oss-20b',
      'qwen3.8-flash-next-ud-UD-Q3_K_XL',
    ]);
    assert.equal(
      CODING_CATALOG_V1.models.filter((m) => m.id === 'gpt-oss-20b').length,
      1,
    );
    assert.ok(
      [...CODING_CATALOG_V1.models, ...CODING_CATALOG_V1.lab_models].every(
        (m) => !m.think_allowed.includes('heavy'),
      ),
    );
    assert.equal(CODING_CATALOG_V1.lab_models.length, 4);
    const lab = unpublishedLabModels();
    assert.deepEqual(
      lab.map((r) => r.id),
      ['nemochonk-nano-95b-a7b-mxfp4', 'devstral-small-2', 'devstral-2', 'qwen3-coder-30b-a3b'],
    );
    assert.ok(lab.every((r) => r.promoted === false));
    assert.equal(lab.find((r) => r.id === 'qwen3-coder-30b-a3b')?.pool, 'eval');
    assert.equal(
      lab.find((r) => r.id === 'qwen3-coder-30b-a3b')?.ollama_tag,
      'qwen3-coder:30b-a3b-q4_K_M',
    );
    const ids = CODING_CATALOG_V1.models.map((m) => m.id).join(' ');
    assert.ok(!/devstral|glm|deepseek/i.test(ids));
    assert.ok(ids.includes('qwen3.8-flash-next-ud-UD-Q3_K_XL'));
    assert.equal(
      CODING_CATALOG_V1.models.find((m) => m.id === 'qwen3.8-flash-next-ud-UD-Q3_K_XL')
        ?.pool,
      'spark',
    );
    assert.equal(isProdCodingPin('qwen3-coder-30b-a3b'), false);
    assert.equal(isProdCodingPin('qwen3.8-flash-next-ud-UD-Q3_K_XL'), true);
    assert.equal(isProdCodingPin('devstral-2'), false);
    const pins = filterToCodingPins([
      { id: 'gpt-oss-20b' },
      { id: 'qwen3-coder-30b-a3b' },
      { id: 'qwen3.8-flash-next-ud-UD-Q3_K_XL' },
      { id: 'devstral-2' },
      { id: 'codestral' },
      { id: 'gpt-oss-120b' },
    ]);
    assert.deepEqual(
      pins.map((p) => p.id),
      ['gpt-oss-20b', 'qwen3.8-flash-next-ud-UD-Q3_K_XL', 'gpt-oss-120b'],
    );
    assert.match(promoteLabModelHint(), /no-op until a fixture CARD/);
    assert.equal(isLabCatalogId('devstral-2'), true);
    assert.equal(isLabCatalogId('qwen3-coder-30b-a3b'), true);
    assert.equal(isLabCatalogId('gpt-oss-20b'), false);
    assert.equal(isLabCatalogId('qwen3.8-flash-next-ud-UD-Q3_K_XL'), false);
    assert.equal(isSelectableCodingId('qwen3.8-flash-next-ud-UD-Q3_K_XL'), true);
    assert.equal(isSelectableCodingId('qwen3-coder-30b-a3b'), true);
    assert.equal(isSelectableCodingId('spockify-auto'), true);
    assert.equal(isSelectableCodingId('codestral'), false);
    const oss20 = CODING_CATALOG_V1.models.find((m) => m.id === 'gpt-oss-20b');
    const oss120 = CODING_CATALOG_V1.models.find((m) => m.id === 'gpt-oss-120b');
    const qwen = CODING_CATALOG_V1.models.find(
      (m) => m.id === 'qwen3.8-flash-next-ud-UD-Q3_K_XL',
    );
    assert.equal(oss20?.num_ctx, 131072);
    assert.equal(oss120?.num_ctx, 131072);
    assert.match(oss20?.num_ctx_source || '', /gpt-oss\.context_length/);
    assert.equal(qwen?.num_ctx, 262144);
    assert.match(qwen?.num_ctx_source || '', /litellm\.yaml/);
    assert.ok(CODING_CATALOG_V1.lab_models.every((m) => m.num_ctx === undefined));
    const litellm = fs.readFileSync(
      path.join(ROOT, '../../config/litellm.yaml'),
      'utf8',
    );
    const qwenBlock = litellm.split('qwen3.8-flash-next-ud-UD-Q3_K_XL')[1] || '';
    assert.match(qwenBlock.slice(0, 500), /num_ctx:\s*262144/);
    const ossBlock = litellm.split('model_name: gpt-oss-20b')[1] || '';
    assert.doesNotMatch(ossBlock.slice(0, 400), /num_ctx:/);
    const picker = codingPickerItems();
    assert.deepEqual(
      picker.map((p) => p.id),
      [
        'spockify-auto',
        'gpt-oss-20b',
        'gpt-oss-120b',
        'qwen3.8-flash-next-ud-UD-Q3_K_XL',
        'nemochonk-nano-95b-a7b-mxfp4',
        'devstral-small-2',
        'devstral-2',
        'qwen3-coder-30b-a3b',
      ],
    );
    assert.ok(picker.filter((p) => p.section === 'lab').every((p) => p.id));
  });

  it('formats session pin HUD', () => {
    assert.equal(
      formatSessionPin({
        harnessId: 'spockify',
        model: 'gpt-oss-20b',
        thinking: 'low',
      }),
      'harness=spockify · gpt-oss-20b · think=low',
    );
    assert.match(
      formatSessionPin({
        harnessId: 'spockify',
        model: 'devstral-2',
        thinking: 'off',
      }),
      /devstral-2 · think=off · evicts 120b-hot/,
    );
    assert.equal(
      formatSessionPin({
        harnessId: 'spockify',
        model: 'devstral-small-2',
        thinking: 'off',
      }),
      'harness=spockify · devstral-small-2 · think=off',
    );
    assert.match(
      formatSessionPin({
        harnessId: 'spockify',
        model: 'gpt-oss-20b',
        thinking: 'off',
        auto: true,
      }),
      /auto → gpt-oss-20b think=off/,
    );
  });

  it('locks Auto to the resolved worker after a write', () => {
    assert.equal(isWriteTool('apply_patch'), true);
    assert.equal(isWriteTool('read_file'), false);
    assert.equal(pinModelAfterWrite('spockify-auto', 'gpt-oss-20b'), 'gpt-oss-20b');
    assert.equal(pinModelAfterWrite('gpt-oss-20b', 'gpt-oss-120b'), 'gpt-oss-20b');
  });

  it('attaches at most two skills by name', () => {
    const all = [
      { id: 'foo', title: 'Foo', path: 'foo.md', body: 'A' },
      { id: 'bar', title: 'Bar', path: 'bar.md', body: 'B' },
      { id: 'baz', title: 'Baz', path: 'baz.md', body: 'C' },
    ];
    const picked = pickSkillsByName(all, ['foo', 'bar', 'baz']);
    assert.equal(picked.length, 2);
    assert.deepEqual(
      picked.map((s) => s.id),
      ['foo', 'bar'],
    );
  });

  it('maps qwen catalog id to the eval Ollama tag and omits think', () => {
    assert.equal(
      resolveUpstreamModelId('qwen3-coder-30b-a3b'),
      'qwen3-coder:30b-a3b-q4_K_M',
    );
    assert.equal(
      matchLabUpstreamId('qwen3-coder-30b-a3b', [
        'gpt-oss-20b',
        'qwen3-coder:30b-a3b-q4_K_M',
      ]),
      'qwen3-coder:30b-a3b-q4_K_M',
    );
    assert.equal(
      matchLabUpstreamId('qwen3-coder-30b-a3b', ['qwen3-coder:30b-a3b-q8_0']),
      'qwen3-coder:30b-a3b-q8_0',
    );
    assert.equal(matchLabUpstreamId('qwen3-coder-30b-a3b', ['gpt-oss-20b']), undefined);
    assert.equal(modelAcceptsThinkFlag('qwen3-coder-30b-a3b'), false);
    assert.equal(modelAcceptsThinkFlag('qwen3-coder:30b-a3b-q4_K_M'), false);
    assert.equal(modelAcceptsThinkFlag('gpt-oss-20b'), true);
    assert.equal(
      modelAcceptsThinkFlag('qwen3.8-flash-next-ud-UD-Q3_K_XL'),
      true,
    );
    assert.deepEqual(
      thinkingRequestFields('qwen3.8-flash-next-ud-UD-Q3_K_XL', 'high'),
      { spockify_thinking: 'high' },
    );
    assert.deepEqual(thinkingRequestFields('qwen3-coder-30b-a3b', 'off'), {});
    assert.deepEqual(thinkingRequestFields('qwen3-coder-30b-a3b', 'high'), {});
    assert.deepEqual(thinkingRequestFields('gpt-oss-20b', 'off'), {});
    assert.deepEqual(thinkingRequestFields('gpt-oss-20b', 'high'), {
      spockify_thinking: 'high',
    });
    assert.equal(isPublicProdHost('https://spockify.eu'), true);
    assert.equal(isPublicProdHost('http://127.0.0.1:11434'), false);
    assert.match(
      formatLabModelMissingError('qwen3-coder-30b-a3b', 'https://spockify.eu'),
      /lab model.*spockify\.eu.*11434/s,
    );
  });
});

it('Nemo candidate is exact, unpromoted and uses upstream effort vocabulary', () => {
  const id = 'nemochonk-nano-95b-a7b-mxfp4';
  assert.equal(isLlamaServerCatalogId(id), true);
  assert.equal(isProdCodingPin(id), false);
  assert.equal(isLabCatalogId(id + '-smaller-quant'), false);
  assert.deepEqual(thinkingRequestFields(id, 'high'), { reasoning_effort: 'high' });
  assert.deepEqual(thinkingRequestFields(id, 'off'), { reasoning_effort: 'off' });
  assert.match(formatLabModelMissingError(id, 'http://127.0.0.1:8790'), /not an Ollama tag/);
});
