import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const decodeXml = value => value.replace(/&(?:amp|lt|gt|quot|apos);/g, match => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[match]));
const chartPoints = xml => [...xml.matchAll(/<c:pt\b[^>]*>\s*<c:v>([\s\S]*?)<\/c:v>\s*<\/c:pt>/g)].map(([, value]) => decodeXml(value));

function verifyChartCache(xml, expected, name) {
  const series = [...xml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)].map(([, value]) => value);
  if (series.length !== expected.series.length) throw new Error(`${name} series count differs from saved specification`);
  for (const [index, actual] of series.entries()) {
    const category = actual.match(/<c:cat>([\s\S]*?)<\/c:cat>/)?.[1];
    const values = actual.match(/<c:val>([\s\S]*?)<\/c:val>/)?.[1];
    const labels = category ? chartPoints(category) : [];
    const numbers = values ? chartPoints(values).map(Number) : [];
    const wanted = expected.series[index];
    if (JSON.stringify(labels) !== JSON.stringify(wanted.labels)) throw new Error(`${name} category labels differ from saved specification`);
    if (numbers.length !== wanted.values.length || numbers.some((value, i) => !Number.isFinite(value) || value !== wanted.values[i]))
      throw new Error(`${name} plotted values differ from saved specification`);
  }
}

async function verifyChartWorkbook(zip, chartName, expected) {
  const relName = `ppt/charts/_rels/${path.posix.basename(chartName)}.rels`;
  const relFile = zip.file(relName);
  if (!relFile) throw new Error(`${chartName} has no embedded workbook relationship`);
  const relationship = await relFile.async('string');
  const target = relationship.match(/Target="(\.\.\/embeddings\/[^"/]+\.xlsx)"/)?.[1];
  const workbookName = target && path.posix.normalize(path.posix.join('ppt/charts', target));
  const workbookFile = workbookName && zip.file(workbookName);
  if (!workbookFile) throw new Error(`${chartName} embedded workbook is missing`);
  const workbook = await JSZip.loadAsync(await workbookFile.async('nodebuffer'));
  const sheetFile = workbook.file('xl/worksheets/sheet1.xml');
  const stringsFile = workbook.file('xl/sharedStrings.xml');
  if (!sheetFile || !stringsFile) throw new Error(`${chartName} embedded workbook lacks cells or shared strings`);
  const stringsXml = await stringsFile.async('string');
  const strings = [...stringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, item]) => [...item.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(([, text]) => decodeXml(text)).join(''));
  const sheetXml = await sheetFile.async('string');
  const cells = new Map([...sheetXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, body]) => {
    const address = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
    const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    const value = /\bt="s"/.test(attrs) ? strings[Number(raw)] : raw;
    return [address, value];
  }));
  for (const [index, series] of expected.series.entries()) {
    const column = String.fromCharCode('B'.charCodeAt(0) + index);
    if (cells.get(`${column}1`) !== series.name) throw new Error(`${chartName} workbook series name differs from saved specification`);
    for (const [row, label] of series.labels.entries()) {
      if (cells.get(`A${row + 2}`) !== label) throw new Error(`${chartName} workbook category labels differ from saved specification`);
      if (Number(cells.get(`${column}${row + 2}`)) !== series.values[row])
        throw new Error(`${chartName} workbook plotted values differ from saved specification`);
    }
  }
}

function run(program, args, timeout = 120000) {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout, maxBuffer: 2_000_000 });
  if (result.status !== 0) throw new Error(`${program} failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
  return result.stdout;
}

export async function inspectPptx(file, expectedSlides, spec) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const names = Object.keys(zip.files);
  const match = pattern => names.filter(name => pattern.test(name));
  const slideFiles = match(/^ppt\/slides\/slide\d+\.xml$/);
  const chartFiles = match(/^ppt\/charts\/chart\d+\.xml$/);
  const noteFiles = match(/^ppt\/notesSlides\/notesSlide\d+\.xml$/);
  const workbookFiles = match(/^ppt\/embeddings\/.*\.xlsx$/);
  const imageFiles = match(/^ppt\/media\//);
  const masterFiles = match(/^ppt\/slideMasters\/slideMaster\d+\.xml$/);
  if (slideFiles.length !== expectedSlides) throw new Error(`PPTX has ${slideFiles.length} slides, expected ${expectedSlides}`);
  if (noteFiles.length !== expectedSlides) throw new Error(`PPTX has ${noteFiles.length} notes, expected ${expectedSlides}`);
  if (masterFiles.length < 1) throw new Error('PPTX has no slide master');
  const xml = await Promise.all(slideFiles.map(name => zip.file(name).async('string')));
  const editableTextRuns = xml.reduce((sum, body) => sum + (body.match(/<a:t>/g) ?? []).length, 0);
  const editableShapes = xml.reduce((sum, body) => sum + (body.match(/<p:sp>/g) ?? []).length, 0);
  const nativeTables = xml.reduce((sum, body) => sum + (body.match(/<a:tbl>/g) ?? []).length, 0);
  const nativePictures = xml.reduce((sum, body) => sum + (body.match(/<p:pic>/g) ?? []).length, 0);
  if (editableTextRuns < expectedSlides || editableShapes < expectedSlides) throw new Error('PPTX lacks expected native text/shapes');
  if (spec) {
    const objects = spec.slides.flatMap(slide => slide.objects);
    const expectedCharts = objects.filter(object => object.kind === 'chart').length;
    const expectedTables = objects.filter(object => object.kind === 'table').length;
    const expectedPictures = objects.filter(object => object.kind === 'image').length;
    const expectedDiagramNodes = objects.filter(object => object.kind === 'diagram').reduce((n, object) => n + object.nodes.length, 0);
    if (chartFiles.length !== expectedCharts || workbookFiles.length !== expectedCharts) throw new Error('PPTX native chart/workbook count differs from specification');
    const orderedCharts = chartFiles.sort((a, b) => Number(a.match(/chart(\d+)/)[1]) - Number(b.match(/chart(\d+)/)[1]));
    const chartObjects = objects.filter(object => object.kind === 'chart');
    for (const [index, name] of orderedCharts.entries()) {
      verifyChartCache(await zip.file(name).async('string'), chartObjects[index], name);
      await verifyChartWorkbook(zip, name, chartObjects[index]);
    }
    if (nativeTables < expectedTables) throw new Error('PPTX omitted a native table');
    if (nativePictures < expectedPictures) throw new Error('PPTX omitted a picture object');
    if (editableShapes < expectedDiagramNodes * 2) throw new Error('PPTX omitted native diagram nodes/text');
  }
  return {
    slideCount: slideFiles.length, noteCount: noteFiles.length,
    chartCount: chartFiles.length, embeddedWorkbookCount: workbookFiles.length,
    pictureCount: imageFiles.length, masterCount: masterFiles.length,
    editableTextRuns, editableShapes, nativeTables, nativePictures,
  };
}

export function renderPreview(pptxFile, outputDir, expectedSlides) {
  const stage = fs.mkdtempSync(path.join(outputDir, '.render-'));
  const profile = path.join(stage, 'lo-profile');
  fs.mkdirSync(profile, { recursive: true });
  const pdfFile = path.join(outputDir, `${path.basename(pptxFile, '.pptx')}.pdf`);
  try {
    run('libreoffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--convert-to', 'pdf:impress_pdf_Export', '--outdir', stage, pptxFile]);
    const stagedPdf = path.join(stage, path.basename(pdfFile));
    if (!fs.existsSync(stagedPdf)) throw new Error('LibreOffice Impress did not produce PDF');
    fs.renameSync(stagedPdf, pdfFile);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  const info = run('pdfinfo', [pdfFile]);
  const count = Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
  if (count !== expectedSlides) throw new Error(`PDF has ${count} pages, expected ${expectedSlides}`);
  const slidesDir = path.join(outputDir, 'slides');
  fs.mkdirSync(slidesDir, { recursive: true });
  run('pdftoppm', ['-f', '1', '-l', String(count), '-png', '-r', '110', pdfFile, path.join(slidesDir, 'slide')]);
  const pngFiles = fs.readdirSync(slidesDir).filter(name => /^slide-\d+\.png$/.test(name)).sort();
  if (pngFiles.length !== count) throw new Error(`Only ${pngFiles.length} slide images rendered`);
  const contactFile = path.join(outputDir, 'contact-sheet.png');
  run('magick', ['montage', ...pngFiles.map(name => path.join(slidesDir, name)), '-thumbnail', '480x270', '-tile', '2x', '-geometry', '+10+10', '-background', '#E8EDF2', contactFile]);
  return { pdfFile, pngFiles: pngFiles.map(name => path.join(slidesDir, name)), contactFile };
}

export function writeManifest(outputDir, specFile, pptxFile, preview, checks, sourceCommit, assets = []) {
  const files = [specFile, ...assets, pptxFile, preview.pdfFile, preview.contactFile, ...preview.pngFiles];
  const manifest = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceCommit,
    checks,
    files: files.map(file => ({ path: path.relative(outputDir, file), bytes: fs.statSync(file).size, sha256: sha256(file) })),
  };
  fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
