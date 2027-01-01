import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validatePlan, planPresentation, requestedSlideCount, languageForBrief, sourceIsGrounded, canonicalSource, revisionMatches } from '../src/planner.mjs';
import { compilePlan } from '../src/layout.mjs';
import { briefRequestsImage, imageRequestForSlide } from '../src/image-direction.mjs';
import { StudioImageClient, parseModelJson } from '../src/model.mjs';
import { audienceCopyIssues, deterministicReview, editorialReview } from '../src/review.mjs';
import { runStudio } from '../src/workflow.mjs';
import { createStudioServer } from '../src/server.mjs';
import { ingestSources, ingestCoverImage, sourceBrief } from '../src/sources.mjs';

const slide = (id, layout, extra = {}) => ({ id, title: `${id} headline`, message: `${id} explains a decision`, layout,
  points: ['First implication', 'Second implication'], notes: `Explain ${id} with context.`, sources: [], ...extra });
const plan = slides => ({ title: 'Distinct brief', audience: 'Executives', purpose: 'Decide a path',
  language: 'en', visualStyle: 'Scandinavian minimalism', narrative: 'Situation to decision', slides });
const magickAvailable = !spawnSync('magick', ['--version'], { stdio: 'ignore' }).error;

test('supplied source is retained, grounded and verified before revision', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-sources-'));
  try {
    const sourceFile = path.join(root, 'research.md');
    fs.writeFileSync(sourceFile, 'Harbor trial found a review bottleneck.');
    const sources = ingestSources(root, [sourceFile]);
    assert.equal(sources.length, 1);
    assert.match(sourceBrief(root, 'Explain the harbor trial.', sources), /Harbor trial found a review bottleneck/);
    assert.equal(ingestSources(root, [sourceFile], sources).length, 1);
    fs.writeFileSync(path.join(root, sources[0].file), 'Changed after import');
    assert.throws(() => sourceBrief(root, 'Explain the harbor trial.', sources), /source changed/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('supplied cover image rejects mislabeled bytes and records its original hash', { skip: !magickAvailable }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-cover-input-'));
  try {
    assert.throws(() => ingestCoverImage(root, { name: 'fake.png', bytes: Buffer.from('not a PNG') }), /extension does not match/);
    const file = path.join(root, 'photo.png');
    assert.equal(spawnSync('magick', ['-size', '160x120', 'xc:teal', file]).status, 0);
    const input = fs.readFileSync(file);
    const saved = ingestCoverImage(root, file);
    assert.equal(saved.width, 160);
    assert.equal(saved.height, 120);
    assert.equal(saved.sha256, crypto.createHash('sha256').update(input).digest('hex'));
    assert.ok(fs.readFileSync(path.join(root, saved.file)).equals(input));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('literal model math escapes remain data for outline validation', () => {
  assert.equal(parseModelJson(String.raw`{"message":"\(T^2 \propto a^3\)"}`).message, String.raw`\(T^2 \propto a^3\)`);
});

test('slide detail accepts an exact requested slide from a wrapped multi-slide response', async () => {
  const outline = plan([slide('opening', 'cover'), slide('middle', 'editorial'), slide('decision', 'closing')]);
  const model = { complete: async messages => {
    const response = messages[0].content.includes('content editor for one slide')
      ? { slides: outline.slides.map(item => ({ id: item.id, points: item.points, notes: item.notes, sources: item.sources })) }
      : outline;
    return { content: JSON.stringify(response), receipt: { provider: 'test-double', model: 'wrapped-response' } };
  } };
  const result = await planPresentation(model, 'Create a three-slide briefing about a fictional decision flow.');
  assert.equal(result.plan.slides.length, 3);
  assert.equal(result.plan.slides[1].notes, outline.slides[1].notes);
});

test('risk detail preserves model table cells from common structured responses', async () => {
  const outline = plan([slide('opening', 'cover'), slide('risk', 'risk'), slide('decision', 'closing')]);
  for (const fields of [{ table: { header: ['Risk', 'Response'], rows: [['Delay', 'Stage rollout']] } },
    { table: [['Risk', 'Response'], ['Delay', 'Stage rollout']] },
    { riskTable: [{ risk: 'Delay', mitigation: 'Stage rollout' }] }]) {
    const model = { complete: async messages => {
      const item = JSON.parse(messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/)?.[1] ?? '{}');
      const response = messages[0].content.includes('content editor for one slide')
        ? { points: [], notes: 'Explain the risk and response.', sources: [], ...(item.id === 'risk' ? fields : {}) }
        : outline;
      return { content: JSON.stringify(response), receipt: { provider: 'test-double', model: 'structured-table' } };
    } };
    const result = await planPresentation(model, 'Create a three-slide briefing about a fictional pilot.');
    assert.deepEqual(result.plan.slides[1].table, [['Risk', fields.riskTable ? 'Mitigation' : 'Response'], ['Delay', 'Stage rollout']]);
  }
});

test('a citation label can wrap only a supplied source URL', () => {
  const brief = 'Supplied NASA NSSDC [Planetary Fact Sheet, metric](https://nssdc.gsfc.nasa.gov/planetary/factsheet/), checked on 31 December 2026.';
  assert.equal(sourceIsGrounded('NASA Planetary Fact Sheet (https://nssdc.gsfc.nasa.gov/planetary/factsheet/)', brief), true);
  assert.equal(canonicalSource('NASA Planetary Fact Sheet (https://nssdc.gsfc.nasa.gov/planetary/factsheet/)', brief), 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/');
  assert.equal(canonicalSource('NASA, https://nssdc.gsfc.nasa.gov/planetary/factsheet/, checked 31 December 2026', brief), 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/');
  assert.equal(canonicalSource('NASA NSSDC Planetary Fact Sheet, metric (accessed 31 Dec 2026)', brief), 'NASA NSSDC Planetary Fact Sheet, metric');
  assert.equal(sourceIsGrounded('NASA Planetary Fact Sheet (https://example.invalid/invented)', brief), false);
  assert.equal(canonicalSource('A', 'Source: A\nThe experiment supports the claim.'), 'Source A');
});

test('model plan compiles content-selected layouts into editable native objects', () => {
  const p = validatePlan(plan([
    slide('opening', 'cover'),
    slide('system', 'architecture', { diagram: { nodes: ['Input', 'Review', 'Output'] } }),
    slide('evidence', 'chart', { chart: { type: 'bar', labels: ['A', 'B'], values: [2, 4], unit: 'Illustrative units' }, sources: ['Fictional test data supplied in brief'] }),
    slide('decision', 'closing'),
  ]));
  const { spec } = compilePlan(p);
  assert.equal(spec.slides.length, 4);
  assert.ok(spec.slides[1].objects.some(object => object.kind === 'diagram'));
  assert.ok(spec.slides[2].objects.some(object => object.kind === 'chart'));
  assert.ok(spec.slides[2].objects.some(object => object.text?.startsWith('Source:')));
  assert.equal(spec.theme.name, 'nordic');
  assert.deepEqual(deterministicReview(p, spec, { slideCount: 4, noteCount: 4 }).filter(x => x.severity === 'critical'), []);
});

test('a different research plan yields a native risk table and editorial composition', () => {
  const p = validatePlan(plan([
    slide('question', 'cover'),
    slide('findings', 'editorial'),
    slide('risks', 'risk', { table: [['Risk', 'Response'], ['Delay', 'Stage rollout']] }),
    slide('answer', 'closing'),
  ]));
  const { spec } = compilePlan(p);
  assert.ok(spec.slides[2].objects.some(object => object.kind === 'table'));
  assert.ok(spec.slides[1].objects.some(object => object.id.includes('editorial-rule')));
  assert.equal(spec.slides.some(s => s.objects.some(o => o.kind === 'image')), false);
});

test('cover omits an overlong purpose line instead of squeezing it into tiny type', () => {
  const p = { ...plan([slide('opening', 'cover'), slide('middle', 'editorial'), slide('decision', 'closing')]), purpose: 'A very long internal purpose statement that explains every intended audience decision, presentation constraint and production instruction in detail.' };
  const { spec } = compilePlan(p);
  assert.ok(!spec.slides[0].objects.some(object => object.id.includes('context')));
  assert.ok(spec.slides[0].objects.some(object => object.id.includes('message')));
});

test('long summary message receives space before four editable points', () => {
  const p = validatePlan(plan([slide('opening', 'cover'), slide('analysis', 'summary', {
    message: 'Approve a time-bounded internal pilot for digital intake of non-emergency maintenance requests, contingent on a privacy review and a clear stop condition if records cannot be reconciled.',
    points: ['First condition', 'Second condition', 'Third condition', 'Fourth condition'],
  }), slide('decision', 'closing')]));
  const { spec } = compilePlan(p);
  const objects = spec.slides[1].objects;
  const message = objects.find(item => item.id.includes('summary-message'));
  const points = objects.filter(item => item.id.includes('point-') && item.kind === 'text');
  assert.equal(message.size, 22);
  assert.equal(points.length, 4);
  assert.ok(points[0].box.y > message.box.y + message.box.h);
  assert.ok(points.at(-1).box.y + points.at(-1).box.h < 6.62);
});

test('long summary and closing points have room for wrapped native text', () => {
  const p = validatePlan(plan([slide('opening', 'cover'), slide('analysis', 'summary', {
    message: 'Approve a time-bounded internal pilot for digital intake of non-emergency maintenance requests, contingent on a privacy review and a clear stop condition if records cannot be reconciled.',
    points: ['One', 'Two', 'Decision: approve the pilot only if a privacy review is completed and a stop condition is defined for unreconciled records.'],
  }), slide('decision', 'closing', {
    points: ['Approve the bounded pilot with human review.', 'Pilot scope: one service desk, one field team, structured request form, human triage queue, daily status review.'],
    sources: ['Fictional pilot notes'],
  })]));
  const { spec } = compilePlan(p);
  const summaryPoints = spec.slides[1].objects.filter(item => item.kind === 'text' && item.id.includes('point-'));
  const closingPoints = spec.slides[2].objects.filter(item => item.kind === 'text' && item.id.includes('point-'));
  const source = spec.slides[2].objects.find(item => item.kind === 'text' && item.id.includes('sources-'));
  assert.equal(summaryPoints.length, 3);
  assert.ok(summaryPoints[2].box.h >= 0.69);
  assert.ok(summaryPoints[2].box.y + summaryPoints[2].box.h < 6.62);
  assert.equal(closingPoints.length, 2);
  assert.ok(closingPoints[1].box.h >= 0.54);
  assert.ok(closingPoints[1].box.y + closingPoints[1].box.h < source.box.y);
});

test('image-led and case-study layouts retain native text and report missing imagery', () => {
  const p = validatePlan(plan([
    slide('opening', 'photo', { visualPrompt: 'Original photograph of a public library reading room' }),
    slide('example', 'case-study'),
    slide('decision', 'closing'),
  ]));
  const absent = compilePlan(p);
  assert.deepEqual(absent.missingAssets, ['opening']);
  assert.ok(absent.spec.slides[0].objects.some(object => object.kind === 'text' && object.text === p.slides[0].title));
  const exampleDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../examples');
  const supplied = compilePlan(p, { specDir: exampleDir, assets: { opening: 'assets/constellation.svg' } });
  assert.deepEqual(supplied.missingAssets, []);
  assert.ok(supplied.spec.slides[0].objects.some(object => object.kind === 'image' && object.box.w === 13.333));
  assert.ok(supplied.spec.slides[1].objects.some(object => object.id.includes('case-message')));
});

test('image direction follows each slide composition and keeps text and data native', () => {
  const p = validatePlan(plan([
    slide('cover', 'cover', { visualPrompt: 'A snow-covered Nordic harbor at dawn', visualKind: 'photo' }),
    slide('system', 'architecture', { diagram: { nodes: ['Input', 'Review'] } }),
    slide('metaphor', 'editorial', { visualPrompt: 'A narrow bridge connecting two islands', visualKind: 'conceptual' }),
    slide('scene', 'photo', { visualPrompt: 'A public library reading room', visualKind: 'photo' }),
  ]));
  const cover = imageRequestForSlide(p, p.slides[0]);
  const metaphor = imageRequestForSlide(p, p.slides[2]);
  const scene = imageRequestForSlide(p, p.slides[3]);
  assert.equal(cover.size, '768x1344');
  assert.equal(metaphor.size, '1024x1024');
  assert.equal(scene.size, '1344x768');
  assert.match(scene.prompt, /left half visually quiet/);
  assert.match(metaphor.prompt, /Original conceptual visual metaphor/);
  assert.match(cover.prompt, /Do not render text, labels, logos, charts, tables, diagrams/);
  assert.equal(imageRequestForSlide(p, p.slides[1]), null);
  assert.throws(() => validatePlan(plan([slide('a', 'cover', { visualKind: 'photo' }), slide('b', 'editorial'), slide('c', 'closing')])), /visualKind needs an image prompt/);
});

test('image request detection respects explicit negation and text-free image instructions', () => {
  assert.equal(briefRequestsImage('No photo or generated illustration is needed for this technical presentation.'), false);
  assert.equal(briefRequestsImage('Use an original illustration without written text.'), true);
  assert.equal(briefRequestsImage('Använd en relevant originalillustration utan skriven text.'), true);
  assert.equal(briefRequestsImage('Create an eight-slide analytical deck with native charts and a table.'), false);
});

test('requested original illustration needs a generation prompt and invalidates a stale cover checkpoint', async () => {
  const p = plan([slide('opening', 'cover'), slide('context', 'editorial'), slide('decision', 'closing')]);
  p.slides[0].image = 'imaginary-cover.jpg';
  const brief = 'Create a presentation about a fictional pilot. Use an original illustration of a person using digital service.';
  let coverCalls = 0;
  let checkpoint;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    if (!match) return { content: JSON.stringify(p), receipt: { model: 'test' } };
    const item = p.slides.find(slide => slide.id === JSON.parse(match[1]).id);
    if (item.id === 'opening') {
      coverCalls++;
      assert.match(user, /Include visualPrompt/);
    }
    return { content: JSON.stringify({ points: item.points, notes: item.notes, sources: [], ...(item.id === 'opening' && coverCalls > 1 ? { visualPrompt: 'A resident and a municipal worker using a digital service together', visualKind: 'illustration' } : {}) }), receipt: { model: 'test' } };
  } };
  const first = await planPresentation(fake, brief, { onCheckpoint: value => { checkpoint = value; } });
  assert.equal(coverCalls, 2);
  assert.equal(first.plan.slides[0].image, undefined);
  assert.match(first.plan.slides[0].visualPrompt, /resident/);
  delete checkpoint.slides[0].visualPrompt;
  coverCalls = 1;
  const resumed = await planPresentation(fake, brief, { checkpoint });
  assert.ok(coverCalls > 1);
  assert.match(resumed.plan.slides[0].visualPrompt, /resident/);
});

test('a nested illustration prompt survives a retry for missing speaker notes', async () => {
  const p = plan([slide('opening', 'cover'), slide('context', 'editorial'), slide('decision', 'closing')]);
  let coverCalls = 0;
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    if (!match) return { content: JSON.stringify(p), receipt: { model: 'test' } };
    const item = p.slides.find(slide => slide.id === JSON.parse(match[1]).id);
    if (item.id === 'opening') coverCalls++;
    const detail = item.id === 'opening' && coverCalls === 1
      ? { points: [], notes: '', sources: [], illustration: { visualPrompt: 'A resident and a municipal worker using digital service together', visualKind: 'illustration' } }
      : { points: item.points, notes: item.notes, sources: [] };
    return { content: JSON.stringify(detail), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation about a fictional pilot. Use an original illustration of a person using digital service.');
  assert.equal(coverCalls, 2);
  assert.match(result.plan.slides[0].visualPrompt, /resident/);
  assert.equal(result.plan.slides[0].visualKind, 'illustration');
  assert.equal(result.plan.slides[0].illustration, undefined);
});

test('outline-only comparison metadata cannot invalidate a valid detailed comparison', async () => {
  const comparison = { leftLabel: 'Pilot', leftPoints: ['Bounded scope'], rightLabel: 'Broad rollout', rightPoints: ['Higher reach'] };
  const p = plan([slide('opening', 'cover'), slide('choice', 'comparison', { comparison }), slide('decision', 'closing')]);
  p.slides[1].comparison = [{ scenario: 'Pilot' }, { scenario: 'Broad rollout' }];
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(slide => slide.id === JSON.parse(match[1]).id) : null;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: [], ...(item.id === 'choice' ? { comparison } : {}) } : p), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation comparing a bounded pilot with a broad rollout.');
  assert.deepEqual(result.plan.slides[1].comparison, comparison);
});

test('image prompts on layouts without picture slots are dropped before generation', async () => {
  const risk = slide('risks', 'risk', { table: [['Risk', 'Response'], ['Delay', 'Human follow-up']], visualPrompt: 'A worker helping a resident', visualKind: 'illustration' });
  const saved = validatePlan(plan([slide('opening', 'cover'), risk, slide('decision', 'closing')]));
  assert.equal(saved.slides[1].visualPrompt, undefined);
  const outline = plan([slide('opening', 'cover'), slide('risks', 'risk', { table: risk.table }), slide('decision', 'closing')]);
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? outline.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: [], table: item.table, ...(item.id === 'risks' ? { visualPrompt: 'A worker helping a resident', visualKind: 'illustration' } : {}) } : outline), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation with a native risk table for a fictional pilot.');
  assert.equal(result.plan.slides[1].visualPrompt, undefined);
});

test('image adapter requests the selected size and records actual PNG dimensions', { skip: !magickAvailable }, async () => {
  const generated = spawnSync('magick', ['-size', '220x180', 'plasma:fractal', 'png:-'], { maxBuffer: 8_000_000 });
  assert.equal(generated.status, 0);
  assert.ok(generated.stdout.length > 1000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-image-test-'));
  const output = path.join(root, 'generated.png');
  const originalFetch = globalThis.fetch;
  let submitted;
  globalThis.fetch = async (url, init) => {
    submitted = { url, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ data: [{ b64_json: generated.stdout.toString('base64') }] }), { status: 200 });
  };
  try {
    const receipt = await new StudioImageClient({ baseUrl: 'http://example.test', model: 'test-image' }).generate('A bridge', output, { size: '768x1344' });
    assert.equal(submitted.url, 'http://example.test/v1/images/generations');
    assert.equal(submitted.body.size, '768x1344');
    assert.equal(receipt.requestedSize, '768x1344');
    assert.equal(receipt.actualSize, '220x180');
    assert.equal(receipt.sha256.length, 64);
    assert.deepEqual(fs.readFileSync(output), generated.stdout);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sourced chart data and slide count are enforced', () => {
  assert.throws(() => validatePlan(plan([slide('a', 'cover'), slide('b', 'chart', { chart: { type: 'bar', labels: ['A', 'B'], values: [1, 2], unit: 'units' } }), slide('c', 'closing')])), /visible source/);
  assert.throws(() => validatePlan(plan([slide('a', 'cover'), slide('b', 'editorial'), slide('c', 'closing')]), 5), /brief requested 5/);
  assert.throws(() => validatePlan(plan([slide('a', 'cover', { visualPrompt: 'Remove left-side colored bar to prevent text clipping.' }), slide('b', 'editorial'), slide('c', 'closing')])), /layout edit, not image content/);
});

test('Swedish written slide counts are respected', () => {
  assert.equal(requestedSlideCount('Skapa en sexbilder lång presentation.'), 6);
  assert.equal(requestedSlideCount('Create an eight-slide technical presentation.'), 8);
  assert.equal(languageForBrief('Skapa en presentation för ledningen med beslut och en plan.'), 'sv');
  assert.equal(languageForBrief('Create a presentation for engineers with a clear decision.'), 'en');
  assert.equal(languageForBrief('Create a presentation in Swedish for the board.'), 'sv');
});

test('outline language and required diagram survive model correction retries', async () => {
  const good = plan([slide('opening', 'cover'), slide('sequence', 'roadmap', { diagram: { nodes: ['Prepare', 'Pilot', 'Review'] } }), slide('decision', 'closing')]);
  const wrongLanguage = { ...good, language: 'sv' };
  let outlineCalls = 0;
  let roadmapCalls = 0;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    if (!match) return { content: JSON.stringify(++outlineCalls === 1 ? wrongLanguage : good), receipt: { model: 'test' } };
    const id = JSON.parse(match[1]).id;
    const item = good.slides.find(slide => slide.id === id);
    if (id === 'sequence') {
      roadmapCalls++;
      if (roadmapCalls === 2) { assert.match(user, /Include diagram:/); assert.match(user, /No digits, percentages, numeric thresholds/); }
    }
    return { content: JSON.stringify(id === 'sequence' && roadmapCalls === 1
      ? { points: ['Finish in 2 weeks'], notes: item.notes, sources: [], diagram: item.diagram }
      : { points: item.points, notes: item.notes, sources: [], diagram: item.diagram }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a technical presentation for engineers with a clear pilot decision.');
  assert.equal(result.plan.language, 'en');
  assert.equal(outlineCalls, 2);
  assert.equal(roadmapCalls, 2);
  assert.deepEqual(result.plan.slides[1].diagram.nodes, ['Prepare', 'Pilot', 'Review']);
});

test('outline retry turns an overlong message into a short takeaway', async () => {
  const good = plan([slide('opening', 'cover'), slide('risks', 'risk', {
    message: 'A bounded pilot needs human review of intake risks.',
    table: [['Risk', 'Response'], ['Duplicate submissions', 'Human review']],
  }), slide('decision', 'closing')]);
  let outlines = 0;
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    if (!match) {
      outlines++;
      assert.match(messages[0].content, /under 120 characters/);
      if (outlines === 2) assert.match(messages[1].content, /No bullet lists, table rows/);
      const bad = structuredClone(good);
      bad.slides[1].message = 'Risk | Response\n' + 'Duplicate submissions | Human review\n'.repeat(8);
      return { content: JSON.stringify(outlines === 1 ? bad : good), receipt: { model: 'test' } };
    }
    const item = good.slides.find(slide => slide.id === JSON.parse(match[1]).id);
    return { content: JSON.stringify({ points: item.points, notes: item.notes, sources: [], table: item.table }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a three-slide executive presentation with a native risk table.');
  assert.equal(outlines, 2);
  assert.equal(result.plan.slides[1].message, good.slides[1].message);
});

test('unsupported percentages inside a native risk table trigger qualitative retry', async () => {
  const p = plan([slide('opening', 'cover'), slide('risks', 'risk', { table: [['Risk', 'Response'], ['Workload', 'Pause for human review']] }), slide('decision', 'closing')]);
  let riskCalls = 0;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(slide => slide.id === JSON.parse(match[1]).id) : null;
    if (item?.id === 'risks') riskCalls++;
    if (riskCalls === 2 && item?.id === 'risks') assert.match(user, /No digits, percentages, numeric thresholds/);
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: [], table: item.id === 'risks' && riskCalls === 1
      ? [['Risk', 'Response'], ['Workload', 'Pause above 30%']] : item.table } : p), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation with a native risk table and qualitative stop conditions.');
  assert.equal(riskCalls, 2);
  assert.deepEqual(result.plan.slides[1].table[1], ['Workload', 'Pause for human review']);
});

test('outline cannot omit an explicitly requested native chart', async () => {
  const missing = plan([slide('opening', 'cover'), slide('analysis', 'editorial'), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async messages => {
    calls++;
    if (calls === 2) assert.match(messages[1].content, /outline lacks explicitly requested native chart/);
    return { content: JSON.stringify(missing), receipt: { model: 'test' } };
  } };
  await assert.rejects(planPresentation(fake, 'Create a presentation with a native chart of supplied values 1 and 2.'), /outline lacks explicitly requested native chart/);
  assert.equal(calls, 3);
});

test('outline rejects a chart-format description as its audience takeaway', async () => {
  const poor = plan([slide('opening', 'cover'), slide('analysis', 'chart', { message: 'A line chart of the annual values' }), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async () => ({ content: JSON.stringify(poor), receipt: { model: 'test', call: ++calls } }) };
  await assert.rejects(planPresentation(fake, 'Create a presentation with a native chart of values 1 and 2.'), /describes its chart instead of stating a takeaway/);
  assert.equal(calls, 3);
});

test('process-detail retries state the point cap and diagram requirement', async () => {
  const p = plan([slide('opening', 'cover'), slide('flow', 'process', { diagram: { nodes: ['Report', 'Review', 'Audit'] } }), slide('decision', 'closing')]);
  let flowCalls = 0;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    if (!match) return { content: JSON.stringify(p), receipt: { model: 'test' } };
    const item = p.slides.find(slide => slide.id === JSON.parse(match[1]).id);
    if (item.id === 'flow') {
      flowCalls++;
      if (flowCalls === 2) {
        assert.match(user, /at most 6 concise distinct points/);
        assert.match(user, /Include diagram:/);
      }
    }
    return { content: JSON.stringify({ points: item.id === 'flow' && flowCalls === 1 ? Array(7).fill('A distinct process detail') : item.points,
      notes: item.notes, sources: [], diagram: item.diagram }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a process presentation for engineers with a proposed audit flow.');
  assert.equal(flowCalls, 2);
  assert.equal(result.plan.slides[1].points.length, 2);
});

test('explicit no-guarantee briefs reject absolute model claims before rendering', async () => {
  const p = plan([slide('opening', 'cover'), slide('flow', 'process', { diagram: { nodes: ['Queue', 'Sync', 'Review'] } }), slide('decision', 'closing')]);
  let flowCalls = 0;
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(slide => slide.id === JSON.parse(match[1]).id) : null;
    if (item?.id === 'flow') flowCalls++;
    if (flowCalls === 2 && item?.id === 'flow') assert.match(messages[1].content, /Remove absolute claims such as zero data loss/);
    return { content: JSON.stringify(item ? { points: item.id === 'flow' && flowCalls === 1 ? ['The queue guarantees zero data loss'] : item.points,
      notes: item.notes, sources: [], diagram: item.diagram } : p), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a process presentation for engineers. Do not invent guarantees.');
  assert.equal(flowCalls, 2);
  assert.deepEqual(result.plan.slides[1].points, p.slides[1].points);
});

test('targeted revision rejects an invented guarantee and preserves other slides', async () => {
  const p = plan([slide('opening', 'cover'), slide('flow', 'process', { diagram: { nodes: ['Queue', 'Sync', 'Review'] } }), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async messages => {
    calls++;
    if (calls === 2) assert.match(messages[1].content, /Remove unsupported quantities, sources and absolute guarantees/);
    return { content: JSON.stringify({ ...p.slides[1], message: calls === 1 ? 'The queue guarantees zero data loss' : 'Local queuing reduces the risk of lost handoffs.' }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a process presentation for engineers. Do not invent guarantees.', { previousPlan: p, revision: 'Clarify the process implication', affectedIds: ['flow'] });
  assert.equal(calls, 2);
  assert.deepEqual(result.plan.slides[0], p.slides[0]);
  assert.equal(result.plan.slides[1].message, 'Local queuing reduces the risk of lost handoffs.');
});

test('multi-slide revision output is retried as one JSON object for the current slide', async () => {
  const p = plan([slide('opening', 'cover'), slide('choice', 'comparison', {
    comparison: { leftLabel: 'Pilot', leftPoints: ['Bounded scope'], rightLabel: 'Broad rollout', rightPoints: ['Higher reach'] },
  }), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async messages => {
    calls++;
    assert.match(messages[0].content, /one complete JSON slide object with id choice/);
    if (calls === 2) assert.match(messages[1].content, /exactly one complete JSON object for slide choice/);
    const updated = { ...p.slides[1], message: 'A bounded pilot tests the choice before a broad rollout.' };
    return { content: calls === 1 ? `${JSON.stringify(updated)}\n${JSON.stringify(p.slides[2])}` : JSON.stringify(updated), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Compare a bounded pilot with a broad rollout.', {
    previousPlan: p, revision: 'Improve the choice and decision slides', affectedIds: ['choice'],
  });
  assert.equal(calls, 2);
  assert.equal(result.plan.slides[1].message, 'A bounded pilot tests the choice before a broad rollout.');
  assert.deepEqual(result.plan.slides[2], p.slides[2]);
});

test('chart correction retries ask for one short takeaway', async () => {
  const p = plan([slide('opening', 'cover'), slide('values', 'chart', { chart: { type: 'line', labels: ['2021', '2022'], values: [0.85, 0.89], unit: '°C' }, sources: ['NASA data'] }), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async messages => {
    calls++;
    if (calls === 2) assert.match(messages[1].content, /one takeaway under 95 characters/);
    return { content: JSON.stringify({ ...p.slides[1], message: calls === 1 ? 'A finding that repeats itself and several unnecessary caveats. '.repeat(4) : 'The later year is warmer within this supplied pair.' }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation with data 2021 0.85 and 2022 0.89. NASA data.', { previousPlan: p, revision: 'Clarify the comparison', affectedIds: ['values'] });
  assert.equal(calls, 2);
  assert.equal(result.plan.slides[1].message, 'The later year is warmer within this supplied pair.');
});

test('planning checkpoint resumes validated slides and rejects a different brief', async () => {
  const p = plan([slide('opening', 'cover'), slide('sequence', 'roadmap', { diagram: { nodes: ['Prepare', 'Pilot', 'Review'] } }), slide('decision', 'closing')]);
  const brief = 'Create a technical presentation for engineers about a proposed pilot.';
  let checkpoint;
  let calls = [];
  let failClosing = true;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const id = match ? JSON.parse(match[1]).id : 'outline';
    calls.push(id);
    if (id === 'decision' && failClosing) throw new Error('injected interruption');
    const item = p.slides.find(slide => slide.id === id);
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: [], diagram: item.diagram } : p), receipt: { model: 'test' } };
  } };
  await assert.rejects(planPresentation(fake, brief, { onCheckpoint: value => { checkpoint = value; } }), /injected interruption/);
  assert.deepEqual(checkpoint.slides.map(item => item.id), ['opening', 'sequence']);
  failClosing = false;
  calls = [];
  const resumed = await planPresentation(fake, brief, { checkpoint, onCheckpoint: value => { checkpoint = value; } });
  assert.deepEqual(calls, ['decision']);
  assert.deepEqual(resumed.receipt.reusedSlideIds, ['opening', 'sequence']);
  assert.equal(resumed.plan.slides.length, 3);
  calls = [];
  await planPresentation(fake, `${brief} Add different instructions.`, { checkpoint });
  assert.ok(calls.includes('outline'));
});

test('phase ordinals are labels rather than factual quantities', async () => {
  const p = plan([slide('opening', 'cover'), slide('phase', 'roadmap', { diagram: { nodes: ['Plan', 'Build'] } }), slide('decision', 'closing')]);
  const fake = { complete: async messages => {
    const match = messages[1].content.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(slide => slide.id === JSON.parse(match[1]).id) : null;
    return { content: JSON.stringify(item ? { points: item.id === 'phase' ? ['Phase 1 – Plan the pilot', 'Phase 2 – Review evidence'] : item.points, notes: item.notes, sources: [], diagram: item.diagram } : p), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation about a proposed pilot for engineers.');
  assert.equal(result.plan.slides[1].points.length, 2);
  const issues = deterministicReview(result.plan, compilePlan(result.plan).spec, { slideCount: 3, noteCount: 3 }, 'Create a presentation about a proposed pilot for engineers.');
  assert.equal(issues.filter(issue => issue.problem.includes('Unqualified number')).length, 0);
});

test('known audience-copy defects are flagged and Swedish renderer labels are localized', () => {
  const swedish = validatePlan({ ...plan([
    slide('opening', 'cover'),
    slide('pilot', 'roadmap', { title: 'Pilotplan – Färdplan och stödanteckningar', message: 'Piloten prövar driftsmodellen', diagram: { nodes: ['Förberedelse', 'Test', 'Beslut'] }, sources: ['Fiktivt underlag'] }),
    slide('source', 'closing', { title: 'Source', message: 'Underlaget avgränsar rekommendationen' }),
  ]), language: 'sv' });
  const issues = audienceCopyIssues(swedish);
  assert.ok(issues.some(issue => issue.slideId === 'pilot' && issue.problem.includes('stödanteckningar')));
  assert.ok(issues.some(issue => issue.slideId === 'source' && issue.problem.includes('English section title')));
  const { spec } = compilePlan(swedish);
  assert.equal(spec.slides[1].section, null);
  assert.ok(spec.slides[1].objects.some(object => object.text === 'GENOMFÖRANDE'));
  assert.ok(spec.slides[1].objects.some(object => object.text?.startsWith('Källa:')));

  const english = plan([
    slide('opening', 'cover'),
    slide('system', 'architecture', { message: 'Editable diagram showing sensor nodes and gateways', diagram: { nodes: ['Sensor', 'Gateway'] } }),
    slide('decision', 'closing', { message: 'Guarantees security and compliance' }),
  ]);
  const englishIssues = audienceCopyIssues(english);
  assert.ok(englishIssues.some(issue => issue.slideId === 'system' && issue.problem.includes('describes the presentation')));
  assert.ok(englishIssues.some(issue => issue.slideId === 'decision' && issue.problem.includes('unqualified guarantee')));
  const stages = plan([slide('opening', 'cover'), slide('flow', 'process', { message: 'Report → Review → Approve → Archive', diagram: { nodes: ['Report', 'Review', 'Approve', 'Archive'] } }), slide('decision', 'closing')]);
  assert.ok(audienceCopyIssues(stages).some(issue => issue.slideId === 'flow' && issue.problem.includes('repeats diagram stages')));
  const data = plan([slide('opening', 'cover'), slide('trend', 'chart', { message: 'A line chart of the six annual anomalies', chart: { type: 'line', labels: ['A', 'B'], values: [1, 2], unit: '°C' }, sources: ['Source supplied in brief'] }), slide('decision', 'closing')]);
  assert.ok(audienceCopyIssues(data).some(issue => issue.slideId === 'trend' && issue.problem.includes('evidence means')));
  const repeatedTable = [['Year', 'Value'], ['A', 'B']];
  const tables = plan([slide('opening', 'cover'), slide('values', 'table', { table: repeatedTable }), slide('limits', 'risk', { table: repeatedTable }), slide('decision', 'closing')]);
  assert.ok(audienceCopyIssues(tables).some(issue => issue.slideId === 'limits' && issue.problem.includes('duplicates slide values')));
  const vague = plan([slide('opening', 'cover'), slide('observations', 'summary', { title: 'Key Observations', message: '• First claim\n• Second claim' }), slide('decision', 'closing', { title: 'Closing' })]);
  assert.ok(audienceCopyIssues(vague).some(issue => issue.slideId === 'observations' && issue.problem.includes('bullet list')));
  assert.ok(audienceCopyIssues(vague).some(issue => issue.slideId === 'decision' && issue.problem.includes('Generic slide title')));
  const recommendation = plan([slide('opening', 'cover'), slide('analysis', 'summary'), slide('decision', 'closing', { title: 'Recommendation' })]);
  assert.ok(audienceCopyIssues(recommendation).some(issue => issue.slideId === 'decision' && issue.severity === 'major' && issue.problem.includes('Generic slide title')));
});

test('Swedish visible English role labels and generic closing titles trigger correction', () => {
  const swedish = validatePlan({ ...plan([
    slide('opening', 'cover'),
    slide('risks', 'risk', { message: 'Digital Service Lead ansvarar för kvalitet', table: [['Risk', 'Åtgärd', 'Ansvar'], ['Fel vägledning', 'Mänsklig granskning', 'Digital Service Lead']] }),
    slide('decision', 'closing', { title: 'Nästa steg' }),
  ]), language: 'sv' });
  const issues = audienceCopyIssues(swedish);
  assert.ok(issues.some(issue => issue.slideId === 'risks' && issue.problem.includes('Untranslated English role')));
  assert.ok(issues.some(issue => issue.slideId === 'decision' && issue.problem.includes('Generic slide title')));
});

test('risk-table production copy is not accepted as the audience takeaway', () => {
  const swedish = validatePlan({ ...plan([
    slide('opening', 'cover'),
    slide('risks', 'risk', { message: 'Risktabell med åtgärder och ansvariga.', table: [['Risk', 'Åtgärd'], ['Fel vägledning', 'Mänsklig granskning']] }),
    slide('decision', 'closing'),
  ]), language: 'sv' });
  assert.ok(audienceCopyIssues(swedish).some(issue => issue.slideId === 'risks' && issue.problem.includes('names the risk table')));
});

test('unsupported numbers are flagged before acceptance', () => {
  const p = validatePlan(plan([slide('a', 'cover'), slide('b', 'summary', { points: ['Success improves by 30%'] }), slide('c', 'closing')]));
  const { spec } = compilePlan(p);
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 }, 'Create a presentation about a fictional program.');
  assert.ok(issues.some(issue => issue.severity === 'major' && issue.problem.includes('30%')));
});

test('grossly overlong native table headlines require correction', () => {
  const p = plan([slide('opening', 'cover'), slide('data', 'table', { message: 'A very long heading that repeats provenance details instead of stating the finding. '.repeat(3), table: [['Year', 'Value'], ['A', 'B']] }), slide('decision', 'closing')]);
  const { spec } = compilePlan(p);
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 });
  assert.ok(issues.some(issue => issue.slideId === 'data' && issue.severity === 'major' && issue.problem.includes('may overflow its box')));
});

test('contrast review uses the actual text panel and catches low contrast inside it', () => {
  const p = validatePlan(plan([slide('a', 'cover'), slide('b', 'editorial'), slide('c', 'closing')]));
  const { spec } = compilePlan(p);
  const panel = { id: 'b-dark-panel', kind: 'shape', shape: 'rect', box: { x: 1, y: 2, w: 5, h: 2 }, fill: '173038' };
  const readable = { id: 'b-readable', kind: 'text', box: { x: 1.2, y: 2.2, w: 4, h: 0.6 }, text: 'Readable on dark', size: 23, color: 'FFFFFF' };
  const unreadable = { id: 'b-unreadable', kind: 'text', box: { x: 1.2, y: 3.1, w: 4, h: 0.6 }, text: 'Pale on dark', size: 23, color: '263C43' };
  spec.slides[1].objects.push(panel, readable, unreadable);
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 });
  assert.ok(!issues.some(issue => issue.problem.startsWith('b-readable has insufficient')));
  assert.ok(issues.some(issue => issue.problem.startsWith('b-unreadable has insufficient')));
});

test('unsupported feedback evidence in a source-free fictional brief is flagged', () => {
  const p = validatePlan(plan([slide('a', 'cover', { points: ['Stakeholder feedback indicates strong support for a trial.'] }), slide('b', 'editorial'), slide('c', 'closing')]));
  const { spec } = compilePlan(p);
  const brief = 'Create three slides for a fictional library pilot using qualitative claims only.';
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 }, brief);
  assert.ok(issues.some(issue => issue.slideId === 'a' && issue.severity === 'major' && issue.problem.includes('evidence absent')));
  assert.ok(!deterministicReview(p, spec, { slideCount: 3, noteCount: 3 }, `${brief} Stakeholder feedback indicates strong support for a trial.`)
    .some(issue => issue.problem.includes('evidence absent')));
});

test('native review catches misaligned bullets, dense copy and small table text', () => {
  const p = validatePlan(plan([slide('a', 'cover'), slide('b', 'table', { table: [['Risk', 'Response'], ['Delay', 'Human review']] }), slide('c', 'closing')]));
  const { spec } = compilePlan(p);
  const tableSlide = spec.slides[1];
  tableSlide.objects.push(
    { id: 'b-point-1', kind: 'text', box: { x: 1, y: 1, w: 2, h: 0.5 }, text: 'First', size: 18, color: 'FFFFFF' },
    { id: 'b-point-2', kind: 'text', box: { x: 1.3, y: 2, w: 2, h: 0.5 }, text: 'Second', size: 18, color: 'FFFFFF' },
  );
  tableSlide.objects.find(object => object.kind === 'table').fontSize = 11;
  tableSlide.objects.push({ id: 'b-dense-copy', kind: 'text', box: { x: 0.5, y: 0.5, w: 12, h: 5 }, text: 'additional '.repeat(165), size: 12, color: 'FFFFFF' });
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 });
  assert.ok(issues.some(issue => issue.slideId === 'b' && issue.problem.includes('inconsistent left alignment')));
  assert.ok(issues.some(issue => issue.slideId === 'b' && issue.problem.includes('too small')));
  assert.ok(issues.some(issue => issue.slideId === 'b' && issue.problem.includes('too dense')));
});

test('native review compares editable chart and table data against the saved plan', () => {
  const p = validatePlan(plan([slide('a', 'cover'), slide('chart', 'chart', { chart: { type: 'bar', labels: ['A', 'B'], values: [10, 20], unit: 'cases' }, sources: ['Source supplied'] }), slide('table', 'table', { table: [['Risk', 'Response'], ['Delay', 'Review']] }), slide('decision', 'closing')]));
  const { spec } = compilePlan(p);
  const savedPlan = structuredClone(p);
  spec.slides[1].objects.find(object => object.kind === 'chart').series[0].values[1] = 90;
  spec.slides[2].objects.find(object => object.kind === 'table').rows[1][1] = 'Ignore';
  assert.equal(p.slides[1].chart.values[1], 20);
  assert.equal(p.slides[2].table[1][1], 'Review');
  const issues = deterministicReview(savedPlan, spec, { slideCount: 4, noteCount: 4 });
  assert.ok(issues.some(issue => issue.slideId === 'chart' && issue.severity === 'critical' && issue.problem.includes('chart data differs')));
  assert.ok(issues.some(issue => issue.slideId === 'table' && issue.severity === 'critical' && issue.problem.includes('table cells differ')));
});

test('four-row comparisons keep native text clear of the conclusion line', () => {
  assert.throws(() => validatePlan(plan([slide('a', 'cover'), slide('b', 'comparison'), slide('c', 'closing')])), /two explicit alternatives/);
  const c = { leftLabel: 'Option A', leftPoints: ['One', 'Two', 'Three', 'Four'], rightLabel: 'Option B', rightPoints: ['Five', 'Six', 'Seven', 'Eight'] };
  const p = validatePlan(plan([slide('a', 'cover', { sources: ['example.test'] }), slide('b', 'comparison', { comparison: c, sources: ['example.test'] }), slide('c', 'closing')]));
  const { spec } = compilePlan(p);
  const issues = deterministicReview(p, spec, { slideCount: 3, noteCount: 3 });
  assert.equal(issues.filter(issue => issue.severity === 'major' && issue.problem.includes('overlaps')).length, 0);
  const divider = spec.slides[1].objects.find(object => object.id.includes('comparison-divider'));
  const conclusion = spec.slides[1].objects.find(object => object.id.includes('comparison-message'));
  assert.ok(divider.box.y + divider.box.h < conclusion.box.y);
  assert.ok(spec.slides[0].objects.some(object => object.kind === 'text' && object.text.includes('Source: example.test')));
  assert.ok(spec.slides[1].objects.some(object => object.kind === 'text' && object.text.includes('Source: example.test')));
});

test('model chart values must come from the supplied brief', async () => {
  const p = plan([slide('a', 'cover'), slide('b', 'chart', { chart: { type: 'bar', labels: ['A', 'B'], values: [10, 99], unit: 'units' }, sources: ['Source: example.test'] }), slide('c', 'closing')]);
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const slideId = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/)?.[1];
    const item = slideId ? p.slides.find(s => s.id === JSON.parse(slideId).id) : null;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: item.sources, chart: item.chart } : p), receipt: { model: 'test' } };
  } };
  await assert.rejects(planPresentation(fake, 'Create a presentation with values 10 and 20. Source: example.test'), /chart contains numbers not supplied/);
  await assert.rejects(planPresentation(fake, 'Create a presentation with value 10. Source: example.test; details at https://example.test/99'), /chart contains numbers not supplied/);
});

test('supplied decimal facts remain whole during numerical grounding', async () => {
  const p = plan([slide('a', 'cover'), slide('b', 'editorial', { message: 'Mercury has a semimajor axis of 57.9 million km.' }), slide('c', 'closing')]);
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    return { content: JSON.stringify(item ? { points: item.points, notes: 'The source rounds this value to 57.9 million km.', sources: item.sources } : p), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Mercury has a semimajor axis of 57.9 million km.');
  assert.equal(result.plan.slides[1].message, 'Mercury has a semimajor axis of 57.9 million km.');
});

test('unsupported numerical claims in the outline trigger a corrected outline', async () => {
  const good = plan([slide('a', 'cover'), slide('b', 'editorial'), slide('c', 'closing')]);
  const bad = structuredClone(good);
  bad.slides[0].message = 'Support work falls by 30%';
  let outlines = 0;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? good.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    if (!item) outlines++;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: item.sources } : outlines === 1 ? bad : good), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a presentation about a fictional support program.');
  assert.equal(outlines, 2);
  assert.equal(result.plan.slides[0].message, good.slides[0].message);
});

test('natural chart request repairs a comparison-only outline before slide details', async () => {
  const good = plan([slide('opening', 'cover'), slide('data', 'chart', { chart: { type: 'bar', labels: ['Mercury', 'Venus'], values: [88, 224], unit: 'days' }, sources: ['NASA'] }), slide('decision', 'closing')]);
  const bad = structuredClone(good);
  bad.slides[1].layout = 'comparison';
  let outlines = 0;
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? good.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    if (!item) outlines++;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: item.sources, chart: item.chart } : outlines === 1 ? bad : good), receipt: { model: 'test' } };
  } };
  const request = 'Create three slides for science educators. Show one native editable comparison chart using NASA values.';
  const result = await planPresentation(fake, `${request} Mercury 88 days; Venus 224 days.`, { requestBrief: request });
  assert.equal(outlines, 1);
  assert.equal(result.plan.slides[1].layout, 'chart');
});

test('unsupported secondary ratio is recorded and pruned after model retries', async () => {
  const good = plan([slide('opening', 'cover'), slide('data', 'editorial'), slide('decision', 'closing')]);
  const badPoint = 'Venus takes roughly 2.5 times as long as Mercury.';
  let decisionAttempts = 0;
  const records = [];
  const fake = { complete: async messages => {
    const user = messages[1].content;
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? good.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    if (item?.id === 'decision') decisionAttempts++;
    return { content: JSON.stringify(item ? { points: item.id === 'decision' ? [badPoint, 'Use the supplied values in teaching.'] : item.points,
      notes: item.notes, sources: item.sources } : good), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create three slides using Mercury 88 days and Venus 224.7 days.', { onCall: record => records.push(record) });
  assert.equal(decisionAttempts, 3);
  assert.ok(!result.plan.slides[2].points.includes(badPoint));
  assert.ok(records.some(record => record.stage === 'numeric-prune' && record.removedPoints.includes(badPoint)));
});

test('editorial review records false missing-chart finding when chart exists elsewhere', async () => {
  const p = plan([slide('opening', 'cover'), slide('data', 'chart', { chart: { type: 'bar', labels: ['A', 'B'], values: [10, 20], unit: 'units' }, sources: ['Source A'] }), slide('decision', 'closing')]);
  const model = { complete: async messages => ({ content: JSON.stringify({ issues: messages[1].content.includes('Slide to proofread:') && JSON.parse(messages[1].content.split('Slide to proofread:\n')[1]).id === 'decision'
    ? [{ slideId: 'decision', severity: 'major', problem: 'The slide does not include the required native chart.', change: 'Add a chart.' }] : [] }), receipt: { model: 'test' } }) };
  const review = await editorialReview(model, 'Show one native chart using Source A.', p);
  assert.equal(review.issues.length, 0);
  assert.equal(review.dismissedIssues.length, 1);
  assert.match(review.dismissedIssues[0].reason, /slide data/);
});

test('revision targeting includes slides that contain uncommon requested terms', () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary', { points: ['Sunrise timing needs rotation data.'] }),
    slide('decision', 'closing', { points: ['Climate is beyond this source.'] })]);
  assert.deepEqual(revisionMatches(p, 'Correct the sunrise and climate claims in every affected slide.'), ['analysis', 'decision']);
});

test('a shorter recommendation request reaches the closing slide and retries an unchanged message', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary'), slide('decision', 'closing', {
    message: 'Approve the bounded internal pilot subject to a privacy review and stop if records cannot be reconciled.',
  })]);
  const revision = 'Make the closing recommendation shorter and replace the cover image.';
  assert.ok(revisionMatches(p, revision).includes('decision'));
  let closingAttempts = 0;
  const model = { complete: async messages => {
    if (messages[0].content.includes('revision editor')) return { content: '{"slideIds":["opening"]}', receipt: { model: 'test' } };
    const id = messages[1].content.match(/Edit only slide ([^;\n]+)/)?.[1];
    const original = p.slides.find(item => item.id === id);
    if (id === 'decision') closingAttempts++;
    if (id === 'decision' && closingAttempts > 1) assert.match(messages[1].content, /closing message is still too long.*at most/i);
    return { content: JSON.stringify({ ...original, message: id === 'decision' && closingAttempts > 1
      ? 'Approve the pilot after privacy review, with a clear stop condition.' : original.message }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(model, 'Create a fictional pilot decision briefing.', { previousPlan: p, revision });
  assert.equal(closingAttempts, 2);
  assert.equal(result.plan.slides[2].message, 'Approve the pilot after privacy review, with a clear stop condition.');
});

test('a requested closing character limit is checked before accepting a revision', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary'), slide('decision', 'closing', {
    message: 'Approve a bounded pilot only after risk review and stop expansion if any critical control remains unresolved.',
  })]);
  let calls = 0;
  const model = { complete: async messages => {
    calls++;
    if (calls === 2) assert.match(messages[1].content, /at most 64 characters/);
    return { content: JSON.stringify({ ...p.slides[2],
      points: calls === 1 ? p.slides[2].points : ['Halt expansion if risks remain unresolved.'],
      notes: calls === 1 ? p.slides[2].notes : 'Halt expansion if critical controls are not ready.',
      message: calls === 1
      ? 'Approve the pilot, but halt expansion if risks are not yet resolved.'
      : 'Approve the pilot; halt expansion if risks remain.' }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(model, 'Create a fictional pilot decision briefing.', {
    previousPlan: p, revision: 'Make the closing recommendation shorter, under 65 characters. Preserve the stop condition in a bullet and speaker notes.', affectedIds: ['decision'],
  });
  assert.equal(calls, 2);
  assert.ok(result.plan.slides[2].message.length < 65);
});

test('a closing-only request preserves the other slides without model selection', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary'), slide('risks', 'risk', {
    table: [['Risk', 'Response'], ['Delay', 'Review']],
  }), slide('decision', 'closing', { message: 'A pilot can proceed with explicit review and stop conditions.' })]);
  let calls = 0;
  const model = { complete: async messages => {
    calls++;
    assert.match(messages[1].content, /Edit only slide decision/);
    return { content: JSON.stringify({ ...p.slides[3], message: 'Approve a bounded pilot; halt if controls fail.' }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(model, 'Create a fictional pilot decision briefing.', {
    previousPlan: p, revision: 'Make the closing recommendation shorter. Preserve the other slides.',
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.plan.slides.slice(0, 3), p.slides.slice(0, 3));
});

test('a closing revision repairs repeated approval copy and carries its stop bullet into notes', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary'), slide('decision', 'closing', {
    message: 'Approve a bounded pilot only after risk review and stop expansion if any critical control remains unresolved.',
    points: ['Approve the bounded pilot.', 'Review controls.', 'Track adoption.', 'Monitor service.', 'Assign owners.', 'Report findings.'],
    notes: 'Explain the pilot decision.',
  })]);
  const repairs = [];
  const model = { complete: async () => ({ content: JSON.stringify({ ...p.slides[2],
    message: 'Approve pilot; halt if risks remain.',
    points: [...p.slides[2].points, '**Stop expansion if critical risks remain unresolved.**'],
  }), receipt: { model: 'test' } }) };
  const result = await planPresentation(model, 'Create a fictional pilot decision briefing.', {
    previousPlan: p,
    revision: 'Shorten the closing recommendation to under 65 characters. Preserve the stop condition in a bullet and speaker notes. Preserve the other slides.',
    onCall: record => repairs.push(record),
  });
  const closing = result.plan.slides[2];
  assert.equal(closing.points.length, 6);
  assert.match(closing.points[1], /^Stop expansion/);
  assert.match(closing.notes, /Stop expansion if critical risks remain unresolved/);
  assert.equal(repairs.filter(record => record.stage === 'revision-deterministic-repair').length, 3);
});

test('editorial review receives notes and sources and dismisses claims contradicted by saved slide data', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary', { sources: ['NASA data'] }), slide('decision', 'closing')]);
  const fake = { complete: async messages => {
    if (messages[0].content.includes('independent presentation editor')) {
      assert.match(messages[1].content, /"notes"/);
      assert.match(messages[1].content, /"sources"/);
      return { content: JSON.stringify({ issues: [
        { slideId: 'analysis', severity: 'major', problem: 'Slide lacks speaker notes', change: 'Add notes' },
        { slideId: 'analysis', severity: 'major', problem: 'NASA source citation is not visible', change: 'Add source' },
        { slideId: 'analysis', severity: 'major', problem: 'No visible citation of the NASA source', change: 'Add source line' },
      ] }), receipt: { model: 'test' } };
    }
    return { content: '{"issues":[]}', receipt: { model: 'test' } };
  } };
  const result = await editorialReview(fake, 'Create a sourced presentation with speaker notes.', p);
  assert.equal(result.issues.length, 0);
  assert.equal(result.dismissedIssues.length, 3);
});

test('revision retries unchanged named claims and removes stale alternate notes', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary', {
    points: ['Orbital period determines sunrise timing.'],
    notes: 'Kepler says the period scales with the cube.',
    speakerNotes: 'Orbital period causes seasons.',
  }), slide('decision', 'closing')]);
  let calls = 0;
  const fake = { complete: async messages => {
    calls++;
    if (calls === 2) assert.match(messages[1].content, /targeted claim unchanged/);
    return { content: JSON.stringify(calls === 1 ? p.slides[1] : {
      ...p.slides[1], points: ['Orbital period is the length of a year.'],
      notes: 'Kepler relates period squared to semimajor axis cubed.',
    }), receipt: { model: 'test' } };
  } };
  const result = await planPresentation(fake, 'Create a science presentation.', {
    previousPlan: p, revision: 'Correct every existing claim containing sunrise, seasons, or Kepler. Remove unsupported implications.', affectedIds: ['analysis'],
  });
  assert.equal(calls, 2);
  assert.equal(result.plan.slides[1].speakerNotes, undefined);
  assert.match(result.plan.slides[1].notes, /period squared/);
});

test('revision may retain an already correct named relation while fixing other claims', async () => {
  const p = plan([slide('opening', 'cover'), slide('analysis', 'summary', {
    points: ['Sunrise timing follows orbital period.'], notes: 'The valid Kepler relation stays in the presenter explanation.',
  }), slide('decision', 'closing')]);
  const fake = { complete: async () => ({ content: JSON.stringify({ ...p.slides[1],
    points: ['Orbital period is the length of a planet year.'] }), receipt: { model: 'test' } }) };
  const result = await planPresentation(fake, 'Create a science presentation.', { previousPlan: p,
    revision: 'Correct every existing claim containing sunrise or Kepler. The valid Kepler relation can stay.', affectedIds: ['analysis'] });
  assert.equal(result.plan.slides[1].notes, p.slides[1].notes);
});

const renderToolsAvailable = ['libreoffice', 'pdfinfo', 'pdftoppm', 'magick'].every(command => !spawnSync(command, ['--version'], { stdio: 'ignore' }).error);

test('persisted workflow builds, reviews, accepts and versions an editable presentation', { skip: !renderToolsAvailable }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-workflow-'));
  const basePlan = plan([
    slide('opening', 'cover', { visualPrompt: 'A Nordic harbor at dawn', visualKind: 'illustration' }),
    slide('flow', 'process', { diagram: { nodes: ['Request', 'Validate', 'Deliver'] } }),
    slide('decision', 'closing'),
  ]);
  const model = { complete: async messages => {
    const system = messages[0].content;
    const user = messages[1].content;
    let response;
    if (system.includes('independent presentation editor') || system.includes('independent presentation proofreader')) response = { issues: [] };
    else if (system.includes('revision editor')) response = { slideIds: ['decision'] };
    else if (system.includes('presentation editor') && user.includes('Slide to revise:')) response = { ...basePlan.slides[2], message: 'A clearer action is approved' };
    else if (system.includes('content editor for one slide')) {
      const id = JSON.parse(user.match(/Slide \d+ of \d+: (\{[^\n]+\})/)?.[1] ?? '{}').id;
      const item = basePlan.slides.find(slide => slide.id === id);
      response = { points: item.points, notes: item.notes, sources: item.sources, diagram: item.diagram };
    } else response = basePlan;
    return { content: JSON.stringify(response), receipt: { provider: 'test-double', model: 'fixed-test-response' } };
  } };
  const visionModel = { complete: async () => ({ content: JSON.stringify({ issues: [] }), receipt: { provider: 'test-double', model: 'fixed-test-response' } }) };
  const imageCalls = [];
  const imageModel = { generate: async (prompt, file, options) => {
    imageCalls.push({ prompt, size: options.size });
    const result = spawnSync('magick', ['-size', '220x180', 'plasma:fractal', file]);
    assert.equal(result.status, 0);
    return { provider: 'test-double', model: 'test-image', requestedSize: options.size };
  } };
  const brief = 'Create a three-slide presentation for a fictional decision flow.';
  try {
    const sourceFile = path.join(root, 'supplied-notes.txt');
    fs.writeFileSync(sourceFile, 'The fictional flow includes a human decision step.');
    const first = await runStudio({ brief, projectDir: root, sourceFiles: [sourceFile], model, visionModel, imageModel, visionQualified: true, maxCorrections: 0 });
    assert.equal(first.status, 'accepted');
    assert.equal(first.final.checks.slideCount, 3);
    assert.equal(first.final.visualReviewed, true);
    assert.ok(fs.existsSync(first.final.pptxFile));
    assert.equal(fs.statSync(root).mode & 0o077, 0);
    assert.equal(fs.statSync(path.join(root, 'project.json')).mode & 0o077, 0);
    const savedProject = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'));
    assert.equal(savedProject.brief, brief);
    assert.equal(savedProject.sources.length, 1);
    assert.ok(fs.existsSync(path.join(root, savedProject.sources[0].file)));
    assert.equal(imageCalls.length, 1);
    assert.equal(imageCalls[0].size, '768x1344');
    assert.ok(first.final.checks.pictureCount > 0);
    const second = await runStudio({ brief, projectDir: root, revision: 'Clarify the decision', model, visionModel, imageModel, visionQualified: true, maxCorrections: 0 });
    assert.equal(second.status, 'accepted');
    assert.equal(imageCalls.length, 1);
    const reusedImage = JSON.parse(fs.readFileSync(path.join(root, 'versions/0002/image-receipts.json'), 'utf8'))[0];
    assert.equal(reusedImage.reusedFromVersion, 1);
    assert.equal(reusedImage.actualSize, '220x180');
    assert.equal(reusedImage.sha256.length, 64);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8')).versions.length, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'versions/0002/plan.json'), 'utf8')).slides[2].message, 'A clearer action is approved');
    await assert.rejects(runStudio({ brief, projectDir: root, revision: 'Clarify the decision again', model: { complete: async () => { throw new Error('injected planning interruption'); } }, visionModel, imageModel, visionQualified: true, maxCorrections: 0 }), /injected planning interruption/);
    const recovered = await runStudio({ brief, projectDir: root, resume: true, model, visionModel, imageModel, visionQualified: true, maxCorrections: 0 });
    assert.equal(recovered.status, 'accepted');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'versions/0004/state.json'), 'utf8')).revision, 'Clarify the decision again');
    const rebuilt = await runStudio({ brief, projectDir: root, rebuild: true, model, visionModel, imageModel, visionQualified: true, maxCorrections: 0 });
    assert.equal(rebuilt.status, 'accepted');
    assert.equal(imageCalls.length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'versions/0005/plan.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(root, 'versions/0004/plan.json'), 'utf8')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Studio job service enforces ownership and delivers the generated PPTX', { skip: !renderToolsAvailable }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-service-'));
  const p = plan([slide('opening', 'cover'), slide('middle', 'editorial'), slide('decision', 'closing')]);
  let injectFailure = false;
  const model = { complete: async messages => {
    if (injectFailure) throw new Error('injected revision failure');
    const system = messages[0].content;
    const user = messages[1].content;
    if (system.includes('independent presentation')) return { content: '{"issues":[]}', receipt: { model: 'test' } };
    if (system.includes('revision editor')) return { content: '{"slideIds":["decision"]}', receipt: { model: 'test' } };
    if (system.includes('presentation editor') && user.includes('Slide to revise:')) return { content: JSON.stringify({ ...p.slides[2], message: 'A refined decision is approved' }), receipt: { model: 'test' } };
    const match = user.match(/Slide \d+ of \d+: (\{[^\n]+\})/);
    const item = match ? p.slides.find(s => s.id === JSON.parse(match[1]).id) : null;
    return { content: JSON.stringify(item ? { points: item.points, notes: item.notes, sources: item.sources } : p), receipt: { model: 'test' } };
  } };
  const visionModel = { complete: async () => ({ content: '{"issues":[]}', receipt: { model: 'test' } }) };
  const server = createStudioServer({ dataDir: root, token: 'test-service-token', model, visionModel, visionQualified: true });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { 'x-studio-token': 'test-service-token', 'x-studio-user-id': 'owner', 'content-type': 'application/json' };
    const invalid = await fetch(`${base}/jobs`, { method: 'POST', headers, body: JSON.stringify({ brief: 'Create a three-slide fictional decision presentation.', sources: [{ name: 'brief.md', dataBase64: 'invalid!' }] }) });
    assert.equal(invalid.status, 400);
    const invalidImage = await fetch(`${base}/jobs`, { method: 'POST', headers, body: JSON.stringify({ brief: 'Create a three-slide fictional decision presentation.', coverImage: { name: 'cover.png', dataBase64: 'invalid!' } }) });
    assert.equal(invalidImage.status, 400);
    const sourceBytes = Buffer.from('The attached source describes a bounded fictional decision.\n');
    const coverFile = path.join(root, 'supplied-cover.png');
    assert.equal(spawnSync('magick', ['-size', '160x120', 'xc:teal', coverFile]).status, 0);
    const coverBytes = fs.readFileSync(coverFile);
    const created = await fetch(`${base}/jobs`, { method: 'POST', headers, body: JSON.stringify({ brief: 'Create a three-slide fictional decision presentation.', sources: [{ name: 'brief.md', dataBase64: sourceBytes.toString('base64') }], coverImage: { name: 'supplied-cover.png', dataBase64: coverBytes.toString('base64') } }) });
    assert.equal(created.status, 202);
    const { id } = await created.json();
    assert.equal((await fetch(`${base}/jobs/${id}`, { headers: { ...headers, 'x-studio-user-id': 'other' } })).status, 404);
    assert.equal((await fetch(`${base}/jobs/${id}/revise`, { method: 'POST', headers: { ...headers, 'x-studio-user-id': 'other' }, body: JSON.stringify({ request: 'Change the title' }) })).status, 404);
    let status;
    for (let i = 0; i < 80; i++) {
      status = await (await fetch(`${base}/jobs/${id}`, { headers })).json();
      if (['accepted', 'partial', 'failed'].includes(status.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(status.status, 'accepted');
    const savedSource = JSON.parse(fs.readFileSync(path.join(root, id, 'project.json'), 'utf8')).sources[0];
    assert.equal(savedSource.name, 'brief.md');
    assert.ok(fs.readFileSync(path.join(root, id, savedSource.file)).equals(sourceBytes));
    const savedImage = JSON.parse(fs.readFileSync(path.join(root, id, 'project.json'), 'utf8')).coverImage;
    assert.equal(savedImage.name, 'supplied-cover.png');
    assert.ok(fs.readFileSync(path.join(root, id, savedImage.file)).equals(coverBytes));
    assert.ok(JSON.parse(fs.readFileSync(path.join(root, id, 'versions/0001/image-receipts.json'), 'utf8')).some(item => item.sourceType === 'user-supplied'));
    assert.equal(status.availableVersion, 1);
    assert.equal(status.versions[0].files.pptx, `/jobs/${id}/files/pptx?version=1`);
    const pptx = await fetch(`${base}${status.files.pptx}`, { headers });
    assert.equal(pptx.status, 200);
    const firstBytes = Buffer.from(await pptx.arrayBuffer());
    assert.ok(firstBytes.byteLength > 10000);
    assert.equal((await fetch(`${base}${status.files.pptx}`, { headers: { ...headers, 'x-studio-user-id': 'other' } })).status, 404);
    const revision = await fetch(`${base}/jobs/${id}/revise`, { method: 'POST', headers, body: JSON.stringify({ request: 'Clarify the decision' }) });
    assert.equal(revision.status, 202);
    await new Promise(resolve => setTimeout(resolve, 100));
    for (let i = 0; i < 80; i++) {
      status = await (await fetch(`${base}/jobs/${id}`, { headers })).json();
      if (status.version === 2 && ['accepted', 'partial', 'failed'].includes(status.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(status.status, 'accepted');
    assert.equal(status.version, 2);
    assert.equal(status.availableVersion, 2);
    assert.equal(status.versions.length, 2);
    const secondBytes = Buffer.from(await (await fetch(`${base}${status.files.pptx}`, { headers })).arrayBuffer());
    assert.notDeepEqual(secondBytes, firstBytes);
    assert.deepEqual(Buffer.from(await (await fetch(`${base}${status.versions[0].files.pptx}`, { headers })).arrayBuffer()), firstBytes);
    assert.equal((await fetch(`${base}/jobs/${id}/files/pptx?version=bad`, { headers })).status, 400);
    injectFailure = true;
    const failedRevision = await fetch(`${base}/jobs/${id}/revise`, { method: 'POST', headers, body: JSON.stringify({ request: 'Fail this revision' }) });
    assert.equal(failedRevision.status, 202);
    for (let i = 0; i < 80; i++) {
      status = await (await fetch(`${base}/jobs/${id}`, { headers })).json();
      if (status.version === 3 && status.status === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(status.status, 'failed');
    assert.equal(status.availableVersion, 2);
    assert.equal(status.versions.length, 3);
    assert.equal(status.versions[2].files, null);
    assert.deepEqual(Buffer.from(await (await fetch(`${base}${status.versions[0].files.pptx}`, { headers })).arrayBuffer()), firstBytes);
    assert.equal((await fetch(`${base}/jobs/${id}/files/pptx`, { headers })).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
