import { execFileSync } from 'node:child_process';

const tokens = value => String(value).normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const decode = value => value.replace(/&#(x[\da-f]+|\d+);|&(?:amp|lt|gt|quot|apos);/gi, match => {
  if (match.startsWith('&#')) {
    const raw = match.slice(2, -1);
    return String.fromCodePoint(Number.parseInt(raw.slice(raw[0].toLowerCase() === 'x' ? 1 : 0), raw[0].toLowerCase() === 'x' ? 16 : 10));
  }
  return { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[match.toLowerCase()] ?? match;
});

function pdfPages(pdfFile) {
  const xml = execFileSync('pdftotext', ['-bbox-layout', pdfFile, '-'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return [...xml.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].map(([, body]) => [...body.matchAll(/<word\b([^>]*)>([\s\S]*?)<\/word>/g)].flatMap(([, attrs, raw]) => {
    const box = Object.fromEntries([...attrs.matchAll(/(xMin|yMin|xMax|yMax)="(-?[\d.]+)"/g)].map(([, key, value]) => [key, Number(value)]));
    if (Object.keys(box).length !== 4) return [];
    return tokens(decode(raw)).map(text => ({ text, ...box }));
  }));
}

function findWords(page, expected, box) {
  const hits = [];
  for (let start = 0; start <= page.length - expected.length; start++) {
    if (page[start].text !== expected[0]) continue;
    if (!expected.every((word, offset) => page[start + offset].text === word)) continue;
    const found = page.slice(start, start + expected.length);
    const bounds = { xMin: Math.min(...found.map(word => word.xMin)), yMin: Math.min(...found.map(word => word.yMin)),
      xMax: Math.max(...found.map(word => word.xMax)), yMax: Math.max(...found.map(word => word.yMax)) };
    // Text is left aligned inside wide native boxes. Center distance can select
    // an identical phrase in a headline instead of the actual bullet below it.
    const distance = Math.abs(bounds.xMin - box.x * 72)
      + Math.abs(bounds.yMin - box.y * 72);
    hits.push({ bounds, distance });
  }
  return hits.sort((a, b) => a.distance - b.distance)[0]?.bounds;
}

// PDF text geometry is from LibreOffice's actual render. It checks editable text
// and diagram node labels, excluding native charts/tables whose internal layout
// is managed by PowerPoint.
export function renderedTextReview(spec, pdfFile, { tolerancePt = 4 } = {}) {
  const pages = pdfPages(pdfFile);
  if (pages.length !== spec.slides.length) throw new Error('Rendered PDF page count mismatch');
  const issues = [];
  const matchedIds = [];
  let matched = 0;
  let eligible = 0;
  for (const [index, slide] of spec.slides.entries()) for (const object of slide.objects.flatMap(item => item.kind === 'text' ? [item]
    : item.kind === 'diagram' ? item.nodes.map(node => ({ ...node, id: `${item.id}-${node.id}-text`, kind: 'diagram-label' })) : [])) {
    const expected = tokens(object.text);
    if (expected.length < 2) continue;
    eligible++;
    const found = findWords(pages[index], expected, object.box);
    if (!found) {
      // Native diagram labels are short, isolated editable objects. A missing
      // complete phrase is actionable, but it does not prove pixel clipping.
      if (object.kind === 'diagram-label') issues.push({ slideId: slide.id, severity: 'major',
        problem: `${object.id} is not fully extractable from the rendered PDF`,
        change: 'Enlarge the node or shorten its label, then inspect the rendered slide', objectId: object.id });
      continue; // Other text can differ because of font substitution or extraction order.
    }
    matched++;
    matchedIds.push(object.id);
    const bounds = { xMin: object.box.x * 72, yMin: object.box.y * 72,
      xMax: (object.box.x + object.box.w) * 72, yMax: (object.box.y + object.box.h) * 72 };
    const spill = { left: bounds.xMin - found.xMin, top: bounds.yMin - found.yMin,
      right: found.xMax - bounds.xMax, bottom: found.yMax - bounds.yMax };
    const excess = Math.max(...Object.values(spill));
    if (excess > tolerancePt) issues.push({ slideId: slide.id, severity: excess > 12 ? 'major' : 'minor',
      problem: `${object.id} rendered text extends ${excess.toFixed(1)}pt beyond its native box`,
      change: 'Enlarge or move the text box, or shorten the visible text', objectId: object.id,
      excessPt: Number(excess.toFixed(1)), spill });
  }
  for (const [index, slide] of spec.slides.entries()) for (const table of slide.objects.filter(object => object.kind === 'table')) {
    let renderedBottom = -Infinity;
    for (const [rowIndex, row] of table.rows.entries()) for (const [columnIndex, cell] of row.entries()) {
      const expected = tokens(cell);
      if (expected.length < 3) continue;
      eligible++;
      const widths = table.columnWidths ?? Array(row.length).fill(table.box.w / row.length);
      const cellBox = { x: table.box.x + widths.slice(0, columnIndex).reduce((sum, width) => sum + width, 0),
        y: table.box.y + table.box.h * rowIndex / table.rows.length,
        w: widths[columnIndex], h: table.box.h / table.rows.length };
      const id = `${table.id}-r${rowIndex + 1}c${columnIndex + 1}`;
      const bounds = findWords(pages[index], expected, cellBox);
      if (bounds) { matched++; matchedIds.push(id); renderedBottom = Math.max(renderedBottom, bounds.yMax); }
      else issues.push({ slideId: slide.id, severity: 'major',
        problem: `${id} is not fully extractable from the rendered PDF`,
        change: 'Shorten the cell text, reduce rows or enlarge the native table and re-render', objectId: id });
    }
    for (const source of slide.objects.filter(object => object.kind === 'text' && /sources/.test(object.id))) {
      const overlapPt = renderedBottom - source.box.y * 72;
      if (overlapPt > tolerancePt) issues.push({ slideId: slide.id, severity: 'major',
        problem: `${table.id} rendered table text overlaps ${source.id} source line by ${overlapPt.toFixed(1)}pt`,
        change: 'Shorten table cells or reduce rows while preserving a readable native font size', objectId: table.id });
    }
  }
  return { issues, matched, eligible, matchedIds, method: 'LibreOffice PDF text bounds via Poppler; editable text spill and table/diagram text completeness, other unmatched text is not adjudicated' };
}

export function shrinkOverflowingText(spec, review, { minimumPt = 18 } = {}) {
  const changes = [];
  for (const issue of review.issues) {
    const slide = spec.slides.find(item => item.id === issue.slideId);
    const object = slide?.objects.find(item => item.id === issue.objectId && item.kind === 'text');
    if (!object || !Number.isFinite(object.size) || object.size <= minimumPt) continue;
    const vertical = Math.max(0, issue.spill?.top ?? 0, issue.spill?.bottom ?? 0);
    const horizontal = Math.max(0, issue.spill?.left ?? 0, issue.spill?.right ?? 0);
    const heightPt = object.box.h * 72;
    const widthPt = object.box.w * 72;
    const factor = Math.min(heightPt / (heightPt + vertical), widthPt / (widthPt + horizontal)) * 0.90;
    const size = Math.max(minimumPt, Math.floor(object.size * factor * 10) / 10);
    if (size >= object.size) continue;
    changes.push({ slideId: slide.id, objectId: object.id, fromPt: object.size, toPt: size });
    object.size = size;
  }
  return changes;
}
