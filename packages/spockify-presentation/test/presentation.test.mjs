import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSpec, validateSpec } from '../src/spec.mjs';
import { buildPresentation } from '../src/render.mjs';
import { inspectPptx } from '../src/qa.mjs';
import { compilePlan } from '../src/layout.mjs';
import JSZip from 'jszip';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const example = path.join(root, 'examples/secure-ai-roadmap.json');
const scratch = path.resolve(root, '../../../../scratch/studio');

test('fixture validates and keeps stable slide and object identifiers', () => {
  const { spec } = loadSpec(example);
  assert.equal(spec.slides.length, 10);
  assert.equal(new Set(spec.slides.map(slide => slide.id)).size, 10);
  assert.ok(spec.slides.every(slide => slide.notes && slide.purpose));
});

test('spec rejects geometry overflow and unsafe assets', () => {
  const { spec, specDir } = loadSpec(example);
  const bad = structuredClone(spec);
  bad.slides[0].objects[0].box.w = 20;
  assert.throws(() => validateSpec(bad, specDir), /exceeds slide bounds/);
  const traversal = structuredClone(spec);
  traversal.slides[0].objects.find(object => object.kind === 'image').asset = '../../secret.png';
  assert.throws(() => validateSpec(traversal, specDir), /escapes specification directory/);
});

test('export contains native chart data, notes, text, shapes and slide master', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-test-'));
  try {
    const { spec, specDir } = loadSpec(example);
    const file = path.join(dir, 'fixture.pptx');
    await buildPresentation(spec, specDir, file);
    const result = await inspectPptx(file, 10);
    assert.equal(result.chartCount, 1);
    assert.equal(result.embeddedWorkbookCount, 1);
    assert.equal(result.noteCount, 10);
    assert.ok(result.editableTextRuns > 50);
    assert.ok(result.editableShapes > 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('native chart labels preserve two-decimal distinctions and identify units', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-decimal-chart-'));
  try {
    const plan = { title: 'Annual anomalies', audience: 'Researchers', purpose: 'Compare supplied values', language: 'en', visualStyle: 'research', narrative: 'Data to interpretation', slides: [
      { id: 'cover', title: 'Annual anomalies', message: 'A bounded comparison', layout: 'cover', points: [], notes: 'Introduce the supplied data.', sources: [] },
      { id: 'values', title: 'The years differ', message: '2022 is above 2021', layout: 'chart', points: [], notes: 'Explain the values.', sources: ['NASA GISTEMP v4'], chart: { type: 'line', labels: ['2021', '2022'], values: [0.85, 0.89], unit: '°C' } },
      { id: 'close', title: 'Use the full series', message: 'Interpret cautiously', layout: 'closing', points: [], notes: 'Close the comparison.', sources: [] },
    ] };
    const { spec } = compilePlan(plan);
    assert.ok(spec.slides[1].objects.some(object => object.kind === 'text' && object.text === '°C'));
    const file = path.join(dir, 'decimal.pptx');
    await buildPresentation(spec, dir, file);
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const chartName = Object.keys(zip.files).find(name => /^ppt\/charts\/chart\d+\.xml$/.test(name));
    assert.ok(chartName);
    const chart = await zip.file(chartName).async('string');
    assert.match(chart, /formatCode="0\.00"/);
    assert.match(chart, /°C/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('copied specification and assets rebuild outside source checkout', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-copy-'));
  try {
    fs.copyFileSync(example, path.join(dir, 'specification.json'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.copyFileSync(path.join(root, 'examples/assets/constellation.svg'), path.join(dir, 'assets/constellation.svg'));
    const { spec, specDir } = loadSpec(path.join(dir, 'specification.json'));
    const file = path.join(dir, 'rebuilt.pptx');
    await buildPresentation(spec, specDir, file);
    assert.equal((await inspectPptx(file, 10)).slideCount, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
