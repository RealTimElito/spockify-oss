import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSpec, validateSpec } from '../src/spec.mjs';
import { buildPresentation } from '../src/render.mjs';
import { inspectPptx, renderPreview } from '../src/qa.mjs';
import { renderedTextReview, shrinkOverflowingText } from '../src/rendered-text-review.mjs';
import { deterministicReview } from '../src/review.mjs';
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
    const savedSeries = structuredClone(spec.slides[1].objects.find(object => object.kind === 'chart').series);
    await buildPresentation(spec, dir, file);
    assert.deepEqual(spec.slides[1].objects.find(object => object.kind === 'chart').series, savedSeries);
    assert.equal((await inspectPptx(file, 3, spec)).chartCount, 1);
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const chartName = Object.keys(zip.files).find(name => /^ppt\/charts\/chart\d+\.xml$/.test(name));
    assert.ok(chartName);
    const chart = await zip.file(chartName).async('string');
    assert.match(chart, /formatCode="0\.00"/);
    assert.match(chart, /°C/);
    const changedLabel = chart.replace('<c:v>2022</c:v>', '<c:v>2042</c:v>');
    assert.notEqual(changedLabel, chart);
    zip.file(chartName, changedLabel);
    const wrongLabel = path.join(dir, 'wrong-label.pptx');
    fs.writeFileSync(wrongLabel, await zip.generateAsync({ type: 'nodebuffer' }));
    await assert.rejects(inspectPptx(wrongLabel, 3, spec), /category labels differ/);
    const changedValue = chart.replace('<c:v>0.89</c:v>', '<c:v>9.89</c:v>');
    assert.notEqual(changedValue, chart);
    zip.file(chartName, changedValue);
    const wrongValue = path.join(dir, 'wrong-value.pptx');
    fs.writeFileSync(wrongValue, await zip.generateAsync({ type: 'nodebuffer' }));
    await assert.rejects(inspectPptx(wrongValue, 3, spec), /plotted values differ/);
    const workbookName = Object.keys(zip.files).find(name => /^ppt\/embeddings\/.*\.xlsx$/.test(name));
    assert.ok(workbookName);
    const alterWorkbook = async (innerName, before, after, outputName) => {
      const outer = await JSZip.loadAsync(fs.readFileSync(file));
      const workbook = await JSZip.loadAsync(await outer.file(workbookName).async('nodebuffer'));
      const original = await workbook.file(innerName).async('string');
      const changed = original.replace(before, after);
      assert.notEqual(changed, original);
      workbook.file(innerName, changed);
      outer.file(workbookName, await workbook.generateAsync({ type: 'nodebuffer' }));
      const output = path.join(dir, outputName);
      fs.writeFileSync(output, await outer.generateAsync({ type: 'nodebuffer' }));
      return output;
    };
    const wrongWorkbookLabel = await alterWorkbook('xl/sharedStrings.xml', '<t>2022</t>', '<t>2042</t>', 'wrong-workbook-label.pptx');
    await assert.rejects(inspectPptx(wrongWorkbookLabel, 3, spec), /workbook category labels differ/);
    const wrongWorkbookValue = await alterWorkbook('xl/worksheets/sheet1.xml', '<c r="B3"><v>0.89</v></c>', '<c r="B3"><v>9.89</v></c>', 'wrong-workbook-value.pptx');
    await assert.rejects(inspectPptx(wrongWorkbookValue, 3, spec), /workbook plotted values differ/);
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

test('actual PDF text bounds reveal overflow and clear after the native box is enlarged', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-rendered-text-'));
  try {
    const { spec } = loadSpec(example);
    spec.slides = [{ id: 'check', title: 'Geometry check', purpose: 'Check the rendered text', notes: 'A controlled layout defect', objects: [
      { id: 'long-copy', kind: 'text', text: 'A privacy review and stop condition are required before the fictional pilot can proceed with digital intake.', size: 22,
        box: { x: 1, y: 2, w: 4.5, h: 0.3 } },
    ] }];
    const first = path.join(dir, 'overflow.pptx');
    await buildPresentation(spec, dir, first);
    const overflow = renderedTextReview(spec, renderPreview(first, dir, 1).pdfFile);
    assert.equal(overflow.matched, 1);
    assert.ok(overflow.issues.some(issue => issue.problem.includes('long-copy rendered text extends')));
    const changed = structuredClone(spec);
    changed.slides[0].objects[0].text = 'Unrelated words that are absent from this rendered document';
    const unmatched = renderedTextReview(changed, path.join(dir, 'overflow.pdf'));
    assert.equal(unmatched.matched, 0);
    assert.equal(unmatched.eligible, 1);
    spec.slides[0].objects[0].box.h = 1.8;
    const second = path.join(dir, 'corrected.pptx');
    await buildPresentation(spec, dir, second);
    const corrected = renderedTextReview(spec, renderPreview(second, dir, 1).pdfFile);
    assert.equal(corrected.matched, 1);
    assert.deepEqual(corrected.issues, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rendered text matches the nearby repeated phrase in a wide native box', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-repeated-text-'));
  try {
    const { spec } = loadSpec(example);
    spec.slides = [{ id: 'repeated', title: 'Repeated phrase', purpose: 'Match actual placement', notes: 'Synthetic control', objects: [
      { id: 'headline', kind: 'text', text: '25% cost savings', size: 30, box: { x: 0.8, y: 1, w: 11, h: 0.7 } },
      { id: 'bullet', kind: 'text', text: '25% cost savings', size: 21, box: { x: 1, y: 4.5, w: 11.2, h: 0.7 } },
    ] }];
    const pptx = path.join(dir, 'repeated.pptx');
    await buildPresentation(spec, dir, pptx);
    const review = renderedTextReview(spec, renderPreview(pptx, dir, 1).pdfFile);
    assert.equal(review.matched, 2);
    assert.deepEqual(review.issues, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('native text correction re-renders and clears a real PDF overflow', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-auto-text-correction-'));
  try {
    const { spec } = loadSpec(example);
    spec.slides = [{ id: 'correction', title: 'Decision', purpose: 'Correct native text', notes: 'Synthetic control', objects: [
      { id: 'decision-message', kind: 'text', text: 'Approve phased launch of the digital intake pilot across five city departments, establish an oversight committee to monitor progress and risk thresholds, and implement a pause protocol if any risk threshold is exceeded.',
        size: 27, box: { x: 0.74, y: 1.86, w: 11.7, h: 1.4 } },
    ] }];
    const beforeFile = path.join(dir, 'before.pptx');
    await buildPresentation(spec, dir, beforeFile);
    const before = renderedTextReview(spec, renderPreview(beforeFile, dir, 1).pdfFile);
    assert.ok(before.issues.some(issue => issue.objectId === 'decision-message'));
    const changes = shrinkOverflowingText(spec, before);
    assert.equal(changes.length, 1);
    const afterFile = path.join(dir, 'after.pptx');
    await buildPresentation(spec, dir, afterFile);
    const after = renderedTextReview(spec, renderPreview(afterFile, dir, 1).pdfFile);
    assert.equal(after.matched, after.eligible);
    assert.deepEqual(after.issues, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a visibly overlapping export is caught by native geometry when PDF text cannot be matched', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-overlap-test-'));
  try {
    const { spec } = loadSpec(example);
    spec.slides = [{ id: 'overlap', title: 'Controlled overlap', purpose: 'Test visible text overlap', notes: 'Synthetic defect', objects: [
      { id: 'first-text', kind: 'text', text: 'Operational readiness requires a bounded pilot and clear ownership.', size: 25,
        box: { x: 1, y: 2, w: 9, h: 0.7 } },
      { id: 'second-text', kind: 'text', text: 'Privacy review must finish before the service opens to users.', size: 25,
        box: { x: 1, y: 2.16, w: 9, h: 0.7 } },
    ] }];
    const pptx = path.join(dir, 'overlap.pptx');
    await buildPresentation(spec, dir, pptx);
    const rendered = renderedTextReview(spec, renderPreview(pptx, dir, 1).pdfFile);
    assert.ok(rendered.matched < rendered.eligible);
    const plan = { language: 'en', slides: [{ id: 'overlap', title: 'Controlled overlap', message: 'A controlled synthetic defect.',
      layout: 'editorial', points: [], notes: 'Synthetic defect', sources: [] }] };
    const issues = deterministicReview(plan, spec, { slideCount: 1, noteCount: 1 }, '', rendered);
    assert.ok(issues.some(issue => issue.severity === 'major' && issue.problem.includes('first-text overlaps second-text')));
    spec.slides[0].objects[1].box.y = 3;
    const correctedPptx = path.join(dir, 'separated.pptx');
    await buildPresentation(spec, dir, correctedPptx);
    const corrected = renderedTextReview(spec, renderPreview(correctedPptx, dir, 1).pdfFile);
    assert.equal(corrected.matched, corrected.eligible);
    assert.ok(!deterministicReview(plan, spec, { slideCount: 1, noteCount: 1 }, '', corrected)
      .some(issue => issue.problem.includes('overlaps')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rendered diagram labels are measured after export', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-diagram-label-test-'));
  try {
    const { spec } = loadSpec(example);
    spec.slides = [{ id: 'diagram', title: 'Diagram label fixture', purpose: 'Check native diagram text', notes: 'Synthetic defect', objects: [
      { id: 'flow', kind: 'diagram', box: { x: 1, y: 2.5, w: 4, h: 2 }, edges: [], nodes: [
        { id: 'gate', text: 'Independent acceptance and operational readiness verification', size: 23,
          box: { x: 1, y: 2.5, w: 2, h: 0.45 } },
      ] },
    ] }];
    const beforeFile = path.join(dir, 'before.pptx');
    await buildPresentation(spec, dir, beforeFile);
    const before = renderedTextReview(spec, renderPreview(beforeFile, dir, 1).pdfFile);
    assert.equal(before.eligible, 1);
    assert.ok(before.issues.some(issue => issue.objectId === 'flow-gate-text'));
    spec.slides[0].objects[0].nodes[0].box = { x: 1, y: 2.5, w: 4, h: 2 };
    const afterFile = path.join(dir, 'after.pptx');
    await buildPresentation(spec, dir, afterFile);
    const after = renderedTextReview(spec, renderPreview(afterFile, dir, 1).pdfFile);
    assert.equal(after.matched, 1);
    assert.deepEqual(after.issues, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a wide native risk response column preserves the final rendered table cell', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-risk-table-test-'));
  try {
    const { spec } = loadSpec(example);
    const rows = [
      ['Risk', 'Likelihood', 'Impact', 'Mitigation Strategy'],
      ['Staffing shortages', 'Medium', 'High', 'Cross-train existing staff and hire part-time evening assistants'],
      ['Security incidents', 'Low', 'High', 'Install CCTV, schedule security patrols, and provide staff safety training'],
      ['Facility downtime', 'Low', 'Medium', 'Pre-schedule maintenance, maintain backup power for critical systems'],
      ['Low patron uptake', 'Medium', 'Medium', 'Targeted outreach campaigns and flexible hours based on usage data'],
      ['Noise/zoning violations', 'Low', 'Low', 'Coordinate with local authorities, enforce quiet hours, and monitor compliance'],
    ];
    spec.slides = [{ id: 'risk', title: 'Risk response', purpose: 'Check full native table rendering', notes: 'Synthetic defect', objects: [
      { id: 'risk-table', kind: 'table', rows, fontSize: 15, box: { x: 0.73, y: 2.58, w: 11.88, h: 3.48 } },
    ] }];
    const beforeFile = path.join(dir, 'before.pptx');
    await buildPresentation(spec, dir, beforeFile);
    const before = renderedTextReview(spec, renderPreview(beforeFile, dir, 1).pdfFile);
    assert.ok(before.issues.some(issue => issue.objectId === 'risk-table-r6c4'));
    const table = spec.slides[0].objects[0];
    table.box.h = 4.32;
    table.columnWidths = [3.0, 1.35, 1.35, 6.18];
    const afterFile = path.join(dir, 'after.pptx');
    await buildPresentation(spec, dir, afterFile);
    const after = renderedTextReview(spec, renderPreview(afterFile, dir, 1).pdfFile);
    assert.equal(after.matched, after.eligible);
    assert.ok(!after.issues.some(issue => issue.objectId?.startsWith('risk-table')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a dense four-column technical failure table keeps its final row on the slide', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-technical-risk-test-'));
  try {
    const rows = [
      ['Component', 'Failure Mode', 'Impact', 'Recovery Action'],
      ['Queue', 'Message loss or duplication', 'Job loss or duplicate processing', 'Re-enqueue with deduplication logic'],
      ['Planning Worker', 'Computation error', 'Incorrect job scheduling', 'Re-run planning with same brief'],
      ['Renderer', 'Rendering crash', 'Missing or corrupted artifact', 'Retry rendering from last checkpoint'],
      ['Artifact Store', 'Storage outage', 'Inaccessible artifacts', 'Failover to secondary store and re-store artifacts'],
      ['Versioned Endpoint', 'Download failure', 'User cannot retrieve artifact', 'Serve cached version or trigger re-render'],
    ];
    const plan = { title: 'Failure boundaries', audience: 'Engineers', purpose: 'Review recovery', language: 'en',
      visualStyle: 'technical', narrative: 'Failure to recovery', slides: [
        { id: 'cover', title: 'Failure boundaries', message: 'Plan for recovery', layout: 'cover', points: [], notes: 'Introduce the design.', sources: [] },
        { id: 'risk', title: 'Recover at each boundary', message: 'Each component isolates failures, allowing partial recovery and minimal impact.',
          layout: 'risk', points: [], notes: 'Explain each row.', sources: [], table: rows },
        { id: 'close', title: 'Review failure handling', message: 'Use checkpoints cautiously', layout: 'closing', points: [], notes: 'Close the lecture.', sources: [] },
      ] };
    const { spec } = compilePlan(plan);
    spec.slides = [spec.slides[1]];
    const table = spec.slides[0].objects.find(object => object.kind === 'table');
    assert.deepEqual(table.columnWidths, [2.25, 2.1, 2.25, 5.28]);
    const pptx = path.join(dir, 'technical-risk.pptx');
    await buildPresentation(spec, dir, pptx);
    const review = renderedTextReview(spec, renderPreview(pptx, dir, 1).pdfFile);
    assert.equal(review.matched, review.eligible);
    assert.ok(!review.issues.some(issue => issue.objectId?.startsWith('risk-table')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rendered table text must clear the visible source line', async () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'studio-table-source-test-'));
  try {
    const { spec } = loadSpec(example);
    const rows = [
      ['Measure', 'Observation method'],
      ['User engagement', 'Track visitor counts and time spent in the evening hours via library check-in logs and access points'],
      ['Staff experience', 'Conduct structured staff debriefs after each evening shift to capture workload and satisfaction'],
      ['Security', 'Review incident reports and security camera logs for any incidents during evening hours'],
      ['Outreach', 'Monitor participation in evening programs and collect informal feedback from attendees'],
      ['Efficiency', 'Analyze energy usage and maintenance logs to assess cost per hour of operation'],
    ];
    spec.slides = [{ id: 'table', title: 'Measure the pilot', purpose: 'Check the source line', notes: 'Synthetic defect', objects: [
      { id: 'measure-table', kind: 'table', rows, fontSize: 15, box: { x: 0.73, y: 2.58, w: 11.88, h: 3.82 } },
      { id: 'table-sources', kind: 'text', text: 'Source: hypothetical planning assumptions', size: 10.5,
        box: { x: 0.65, y: 6.62, w: 12, h: 0.42 } },
    ] }];
    const beforeFile = path.join(dir, 'before.pptx');
    await buildPresentation(spec, dir, beforeFile);
    const before = renderedTextReview(spec, renderPreview(beforeFile, dir, 1).pdfFile);
    assert.ok(before.issues.some(issue => issue.problem.includes('rendered table text overlaps')));
    spec.slides[0].objects[0].fontSize = 13;
    const afterFile = path.join(dir, 'after.pptx');
    await buildPresentation(spec, dir, afterFile);
    const after = renderedTextReview(spec, renderPreview(afterFile, dir, 1).pdfFile);
    assert.ok(!after.issues.some(issue => issue.problem.includes('rendered table text overlaps')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
