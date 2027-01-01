import fs from 'node:fs';
import path from 'node:path';

export const WIDTH = 13.333;
export const HEIGHT = 7.5;
const kinds = new Set(['text', 'shape', 'chart', 'table', 'diagram', 'image']);
const hex = /^[0-9A-Fa-f]{6}$/;

function insist(condition, message) {
  if (!condition) throw new Error(`Invalid presentation specification: ${message}`);
}

function shortText(value, label, max = 8000) {
  insist(typeof value === 'string' && value.length <= max, `${label} must be text of at most ${max} characters`);
}

function box(value, label) {
  insist(value && typeof value === 'object', `${label} requires a box`);
  for (const key of ['x', 'y', 'w', 'h']) insist(Number.isFinite(value[key]), `${label}.${key} must be finite`);
  insist(value.x >= 0 && value.y >= 0 && value.w > 0 && value.h > 0, `${label} has nonpositive geometry`);
  insist(value.x + value.w <= WIDTH + 0.01 && value.y + value.h <= HEIGHT + 0.01, `${label} exceeds slide bounds`);
}

export function validateSpec(spec, specDir) {
  insist(spec && typeof spec === 'object' && spec.schemaVersion === 1, 'schemaVersion must be 1');
  insist(typeof spec.id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(spec.id), 'invalid presentation id');
  for (const key of ['title', 'language', 'audience', 'purpose']) shortText(spec[key], key, 500);
  insist(Number.isFinite(spec.durationMinutes) && spec.durationMinutes > 0 && spec.durationMinutes <= 240, 'invalid duration');
  insist(spec.aspectRatio === '16:9', 'only 16:9 is supported');
  insist(spec.theme && typeof spec.theme === 'object', 'theme required');
  for (const key of ['background', 'ink', 'muted', 'accent', 'accent2']) insist(hex.test(spec.theme[key]), `theme.${key} must be six-digit hex`);
  for (const key of ['headFont', 'bodyFont']) shortText(spec.theme[key], `theme.${key}`, 100);
  insist(Array.isArray(spec.slides) && spec.slides.length > 0 && spec.slides.length <= 60, '1–60 slides required');
  const ids = new Set();
  for (const [index, slide] of spec.slides.entries()) {
    insist(slide && typeof slide === 'object', `slide ${index + 1} missing`);
    insist(typeof slide.id === 'string' && /^[a-z0-9-]+$/.test(slide.id) && !ids.has(slide.id), `duplicate/invalid slide id ${slide.id}`);
    ids.add(slide.id);
    shortText(slide.title, `slide ${slide.id} title`, 240);
    shortText(slide.purpose, `slide ${slide.id} purpose`, 1000);
    shortText(slide.notes ?? '', `slide ${slide.id} notes`);
    insist(Array.isArray(slide.objects) && slide.objects.length <= 80, `slide ${slide.id} objects invalid`);
    const objectIds = new Set();
    for (const object of slide.objects) {
      insist(object && kinds.has(object.kind), `slide ${slide.id} has unknown object kind`);
      insist(typeof object.id === 'string' && /^[a-z0-9-]+$/.test(object.id) && !objectIds.has(object.id), `slide ${slide.id} has duplicate/invalid object id`);
      objectIds.add(object.id);
      box(object.box, `${slide.id}/${object.id}`);
      if (object.kind === 'text') shortText(object.text, `${object.id}.text`);
      if (object.kind === 'shape') insist(['rect', 'roundRect', 'ellipse', 'line'].includes(object.shape), `unsupported shape ${object.shape}`);
      if (object.kind === 'chart') {
        insist(['bar', 'line', 'doughnut'].includes(object.chartType), `unsupported chart ${object.chartType}`);
        insist(Array.isArray(object.series) && object.series.length > 0 && object.series.length <= 8, `${object.id} requires 1–8 series`);
        for (const series of object.series) {
          shortText(series.name, `${object.id}.series.name`, 120);
          insist(Array.isArray(series.labels) && Array.isArray(series.values) && series.labels.length === series.values.length && series.labels.length > 0 && series.labels.length <= 24, `${object.id} labels/values mismatch`);
          insist(series.labels.every(label => typeof label === 'string' && label.length <= 100) && series.values.every(Number.isFinite), `${object.id} has invalid chart data`);
        }
      }
      if (object.kind === 'table') {
        insist(Array.isArray(object.rows) && object.rows.length > 0 && object.rows.length <= 20 && object.rows.every(row => Array.isArray(row) && row.length > 0 && row.length <= 8 && row.every(cell => typeof cell === 'string' && cell.length <= 300)), `${object.id} has invalid table rows`);
        if (object.columnWidths !== undefined) insist(Array.isArray(object.columnWidths) && object.columnWidths.length === object.rows[0].length
          && object.columnWidths.every(width => Number.isFinite(width) && width > 0)
          && Math.abs(object.columnWidths.reduce((sum, width) => sum + width, 0) - object.box.w) < 0.01,
        `${object.id} column widths must match the table box`);
      }
      if (object.kind === 'diagram') {
        insist(Array.isArray(object.nodes) && object.nodes.length > 0 && object.nodes.length <= 20, `${object.id} needs diagram nodes`);
        const nodeIds = new Set();
        for (const node of object.nodes) {
          insist(typeof node.id === 'string' && !nodeIds.has(node.id), `${object.id} node id invalid`);
          nodeIds.add(node.id);
          shortText(node.text, `${object.id} node text`, 200);
          box(node.box, `${object.id}/${node.id}`);
        }
        insist(Array.isArray(object.edges) && object.edges.every(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to) && edge.from !== edge.to), `${object.id} edges invalid`);
      }
      if (object.kind === 'image') {
        insist(typeof object.asset === 'string' && !path.isAbsolute(object.asset), `${object.id} image asset must be relative`);
        const file = path.resolve(specDir, object.asset);
        insist(file.startsWith(path.resolve(specDir) + path.sep), `${object.id} image escapes specification directory`);
        insist(/\.(png|jpe?g|svg)$/i.test(file) && fs.existsSync(file) && fs.statSync(file).size <= 15_000_000, `${object.id} image missing, too large or unsupported`);
        insist(fs.realpathSync(file).startsWith(fs.realpathSync(specDir) + path.sep), `${object.id} image symlink escapes specification directory`);
        if (/\.svg$/i.test(file)) {
          const svg = fs.readFileSync(file, 'utf8');
          insist(!/<script\b|<foreignObject\b|\b(?:href|src)\s*=|url\s*\(/i.test(svg), `${object.id} SVG contains active or external content`);
        }
      }
    }
    if (slide.sources !== undefined) insist(Array.isArray(slide.sources) && slide.sources.every(source => typeof source === 'string' && source.length <= 500), `${slide.id} source list invalid`);
  }
  return spec;
}

export function loadSpec(file) {
  const absolute = path.resolve(file);
  const spec = JSON.parse(fs.readFileSync(absolute, 'utf8'));
  return { spec: validateSpec(spec, path.dirname(absolute)), specDir: path.dirname(absolute) };
}
