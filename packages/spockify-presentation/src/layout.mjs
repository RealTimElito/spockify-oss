import { validateSpec } from './spec.mjs';

const palettes = {
  nordic: { background: 'F7F9F8', ink: '17282B', muted: '627478', accent: '006D68', accent2: 'C87843', headFont: 'Aptos Display', bodyFont: 'Aptos' },
  corporate: { background: 'F7F9FC', ink: '17243A', muted: '60718A', accent: '174F96', accent2: 'D69A3A', headFont: 'Aptos Display', bodyFont: 'Aptos' },
  technical: { background: 'F5F8FB', ink: '13273A', muted: '5A6F81', accent: '087C96', accent2: 'D96A4C', headFont: 'Aptos Display', bodyFont: 'Aptos' },
  research: { background: 'FAF9F6', ink: '262E34', muted: '657176', accent: '335B64', accent2: 'B57B45', headFont: 'Aptos Display', bodyFont: 'Aptos' },
};

export function selectTheme(style) {
  const s = style.toLowerCase();
  if (/scandinav|nordic|minimal|skandinav/.test(s)) return { name: 'nordic', ...palettes.nordic };
  if (/engineer|technical|architecture|teknisk/.test(s)) return { name: 'technical', ...palettes.technical };
  if (/research|academic|analysis|forskning|data.cent|vetenskap/.test(s)) return { name: 'research', ...palettes.research };
  return { name: 'corporate', ...palettes.corporate };
}

const safeId = value => String(value).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

function writer(slide, theme, language) {
  let serial = 0;
  let sourceAdded = false;
  const id = name => `${slide.id}-${safeId(name)}-${++serial}`;
  const objects = [];
  const text = (name, value, x, y, w, h, size = 21, extra = {}) => objects.push({ id: id(name), kind: 'text', text: String(value), box: { x, y, w, h }, size, ...extra });
  const rect = (name, x, y, w, h, fill = theme.accent, extra = {}) => objects.push({ id: id(name), kind: 'shape', shape: 'rect', box: { x, y, w, h }, fill, ...extra });
  const points = (list, x, y, w, { size = 21, gap = 0.78, limit = 5 } = {}) => list.slice(0, limit).forEach((point, index) => {
    rect('point-marker', x, y + index * gap + 0.12, 0.09, 0.09);
    text('point', point, x + 0.25, y + index * gap, w - 0.25, gap - 0.06, size);
  });
  const source = ({ y = 6.62, h = 0.42, size = 10.5 } = {}) => {
    if (!slide.sources?.length || sourceAdded) return;
    text('sources', `${language === 'sv' ? 'Källa' : 'Source'}: ${slide.sources.join(' · ')}`.slice(0, 250), 0.65, y, 12.0, h, size, { color: theme.muted });
    sourceAdded = true;
  };
  return { objects, text, rect, points, source, id };
}

function diagram(writer, slide, theme, layout, language) {
  const labels = slide.diagram?.nodes?.length ? slide.diagram.nodes : slide.points.slice(0, 5);
  if (labels.length < 2) throw new Error(`Slide ${slide.id} requires at least two diagram stages`);
  const count = labels.length;
  if (layout === 'architecture' && slide.diagram?.edges?.length) {
    const incoming = Array(count).fill(0);
    const outgoing = Array.from({ length: count }, () => []);
    for (const [from, to] of slide.diagram.edges) { incoming[to - 1]++; outgoing[from - 1].push(to - 1); }
    const queue = incoming.map((degree, index) => degree === 0 ? index : -1).filter(index => index >= 0);
    const levels = Array(count).fill(0);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const index = queue[cursor];
      for (const next of outgoing[index]) {
        levels[next] = Math.max(levels[next], levels[index] + 1);
        if (--incoming[next] === 0) queue.push(next);
      }
    }
    if (queue.length !== count) throw new Error(`Slide ${slide.id} architecture diagram has cyclic edges`);
    const columns = Math.max(...levels) + 1;
    const grouped = Array.from({ length: columns }, () => []);
    levels.forEach((column, index) => grouped[column].push(index));
    const gap = 0.45;
    const width = Math.min(2.85, (11.85 - (columns - 1) * gap) / columns);
    const total = columns * width + (columns - 1) * gap;
    const left = (13.333 - total) / 2;
    const top = 1.98;
    const areaHeight = 2.75;
    const maxRows = Math.max(...grouped.map(group => group.length));
    const height = maxRows > 2 ? 0.77 : 1.0;
    const nodes = Array(count);
    for (const [column, group] of grouped.entries()) {
      const rowGap = (areaHeight - group.length * height) / (group.length + 1);
      for (const [row, index] of group.entries()) nodes[index] = { id: `step-${index + 1}`, text: labels[index],
        box: { x: left + column * (width + gap), y: top + rowGap * (row + 1) + height * row, w: width, h: height },
        fill: theme.background, border: theme.accent, size: width < 2.25 ? 13 : width < 2.75 ? 15 : 17 };
    }
    writer.objects.push({ id: writer.id('diagram'), kind: 'diagram', box: { x: left, y: top, w: total, h: areaHeight }, nodes,
      edges: slide.diagram.edges.map(([from, to]) => ({ from: `step-${from}`, to: `step-${to}` })) });
    writer.text('diagram-message', slide.message, 0.88, 4.85, 11.6, 1.08, 23, { bold: true });
    return;
  }
  const gap = layout === 'architecture' ? 0.42 : 0.35;
  const preferredWidth = count === 2 ? 4.2 : count === 3 ? 3.65 : count === 4 ? 2.65 : 2.1;
  const width = Math.min(preferredWidth, (11.85 - (count - 1) * gap) / count);
  const total = count * width + (count - 1) * gap;
  const left = (13.333 - total) / 2;
  const y = layout === 'architecture' ? 2.42 : 2.62;
  const height = 1.55;
  const nodes = labels.map((label, index) => ({ id: `step-${index + 1}`, text: label,
    box: { x: left + index * (width + gap), y, w: width, h: height },
    fill: theme.background, border: theme.accent, size: count > 4 ? 14 : count === 4 ? 17 : count === 3 ? 18 : 21 }));
  writer.objects.push({ id: writer.id('diagram'), kind: 'diagram', box: { x: left, y, w: total, h: height }, nodes,
    edges: nodes.slice(0, -1).map((node, index) => ({ from: node.id, to: nodes[index + 1].id })) });
  if (layout === 'timeline' || layout === 'roadmap') {
    writer.text('phase-caption', layout === 'timeline' ? (language === 'sv' ? 'TIDSLINJE' : 'SEQUENCE') : (language === 'sv' ? 'GENOMFÖRANDE' : 'IMPLEMENTATION PATH'), left, 2.2, total, 0.3, 10, { bold: true, color: theme.accent });
  }
  writer.text('diagram-message', slide.message, 0.88, 4.85, 11.6, 1.08, 23, { bold: true });
}

export function compilePlan(plan, { id, assets = {}, specDir = '.' } = {}) {
  const theme = selectTheme(plan.visualStyle);
  const presentationId = id || safeId(plan.title).slice(0, 60) || 'studio-presentation';
  const missingAssets = [];
  const slides = plan.slides.map((slide, index) => {
    const w = writer(slide, theme, plan.language);
    const imageAsset = assets[slide.id];
    const image = (box) => {
      if (!slide.visualPrompt) return false;
      if (!imageAsset) { missingAssets.push(slide.id); return false; }
      w.objects.push({ id: w.id('illustration'), kind: 'image', asset: imageAsset, box, fit: 'crop', altText: slide.visualPrompt });
      return true;
    };
    if (slide.layout === 'cover') {
      w.rect('cover-stripe', 0.0, 0.0, 0.17, 7.5);
      const pictured = image({ x: 7.6, y: 0.0, w: 5.73, h: 7.0 });
      w.text('eyebrow', plan.audience.toUpperCase(), 0.72, 0.7, 6.3, 0.35, 11, { bold: true, color: theme.accent });
      w.text('headline', slide.title, 0.72, 1.5, pictured ? 6.45 : 11.7, 2.0, 39, { bold: true, valign: 'mid' });
      w.text('message', slide.message, 0.74, 4.12, pictured ? 5.9 : 10.7, 1.4, 24);
      if (plan.purpose.length <= (pictured ? 70 : 100)) w.text('context', plan.purpose, 0.74, 6.22, pictured ? 6.2 : 11.6, 0.45, 12, { color: theme.muted });
    } else if (slide.layout === 'photo') {
      const pictured = image({ x: 0, y: 0, w: 13.333, h: 7.5 });
      if (!pictured) w.rect('missing-photo-ground', 0, 0, 13.333, 7.5, theme.ink);
      w.rect('photo-text-ground', 0, 0, 7.65, 7.5, theme.ink, { transparency: pictured ? 8 : 0 });
      w.rect('photo-accent', 0.7, 1.22, 0.84, 0.075, theme.accent2);
      w.text('photo-title', slide.title, 0.72, 1.72, 6.25, 1.55, 37, { bold: true, color: 'FFFFFF' });
      w.text('photo-message', slide.message, 0.74, 3.65, 5.85, 1.65, 24, { color: 'FFFFFF' });
      if (slide.sources?.length) w.text('photo-sources', `${plan.language === 'sv' ? 'Källa' : 'Source'}: ${slide.sources.join(' · ')}`.slice(0, 220), 0.74, 6.62, 6.1, 0.4, 10.5, { color: 'FFFFFF' });
    } else if (slide.layout === 'closing') {
      w.rect('closing-stripe', 0.0, 0.0, 0.17, 7.5);
      const closingLabel = /^(sources?|källor?)$/i.test(slide.title.trim()) ? slide.title.toUpperCase() : plan.language === 'sv' ? 'REKOMMENDATION' : 'RECOMMENDATION';
      w.text('recommendation-label', closingLabel, 0.74, 1.05, 7.3, 0.35, 11, { bold: true, color: theme.accent });
      w.text('conclusion', slide.title, 0.74, 1.85, 11.6, 1.55, 37, { bold: true });
      w.text('call-to-action', slide.message, 0.74, 4.02, 10.9, 1.35, 25);
      w.points(slide.points, 0.78, 5.42, 11, { size: 15, gap: 0.6, limit: 2 });
      w.source({ y: 6.78, h: 0.24, size: 10 });
    } else if (slide.layout === 'section') {
      w.rect('section-rule', 0.7, 2.25, 1.25, 0.08);
      w.text('section-message', slide.message, 0.74, 2.75, 11.6, 2.45, 34, { bold: true });
    } else if (['architecture', 'process', 'timeline', 'roadmap'].includes(slide.layout)) {
      diagram(w, slide, theme, slide.layout, plan.language);
    } else if (slide.layout === 'chart' && slide.chart) {
      w.text('chart-reference', slide.chart.title ? `${slide.chart.title} · ${slide.chart.unit}` : slide.chart.unit, 0.72, 1.5, 8.1, 0.28, 11, { color: theme.muted });
      w.objects.push({ id: w.id('chart'), kind: 'chart', chartType: slide.chart.type,
        series: [{ name: slide.chart.unit, labels: [...slide.chart.labels], values: [...slide.chart.values] }],
        box: { x: 0.72, y: 1.85, w: 8.1, h: 4.62 }, altText: `${slide.message}. ${slide.chart.unit}`, showValues: true });
      w.rect('chart-divider', 9.18, 1.95, 0.035, 4.45, theme.accent);
      w.text('chart-insight', slide.message, 9.48, 2.12, 3.08, 2.0, 22, { bold: true });
      w.points(slide.points, 9.48, 4.38, 3.0, { size: 13, gap: 1.12, limit: 2 });
      w.source();
    } else if (['table', 'risk'].includes(slide.layout) && slide.table) {
      const longMessage = slide.message.length > 115;
      const needsTallRows = slide.table.some(row => row.some(cell => cell.length > 50));
      const denseRisk = slide.layout === 'risk' && slide.table[0].length === 4 && slide.table.length >= 6;
      const roleAccessTable = slide.layout === 'risk' && slide.table[0].length === 4
        && /\brole\b/i.test(slide.table[0][0]) && /responsibilit/i.test(slide.table[0][1])
        && /access/i.test(slide.table[0][2]);
      const maxTableHeight = slide.sources?.length ? (longMessage ? 3.52 : 3.82) : (longMessage ? 3.88 : 4.32);
      const fontSize = denseRisk ? (slide.sources?.length ? 12 : 12.5)
        : slide.sources?.length && needsTallRows && slide.table.length >= 6 ? 13
        : slide.table.length > 7 ? 12.5 : slide.table.length > 6 ? 13.5 : 15;
      w.text('table-message', slide.message, 0.72, longMessage ? 1.58 : 1.72, 11.9, longMessage ? 1.08 : 0.7, longMessage ? 18 : 22, { bold: true });
      w.objects.push({ id: w.id('table'), kind: 'table', rows: slide.table.map(row => [...row]),
        box: { x: 0.73, y: longMessage ? 2.83 : 2.58, w: 11.88,
          h: Math.min(maxTableHeight, denseRisk ? 4.05 : slide.table.length * (needsTallRows ? 0.72 : 0.58)) },
        columnWidths: roleAccessTable ? [2.35, 3.05, 2.2, 4.28]
          : denseRisk ? [2.25, 2.1, 2.25, 5.28]
          : slide.layout === 'risk' && slide.table[0].length === 4 ? [3.0, 1.35, 1.35, 6.18] : undefined,
        fontSize });
      w.source();
    } else if (slide.layout === 'comparison') {
      const half = Math.ceil(slide.points.length / 2);
      const comparison = slide.comparison ?? { leftLabel: slide.points[0] ?? 'CURRENT', leftPoints: slide.points.slice(1, half), rightLabel: slide.points[half] ?? 'FUTURE', rightPoints: slide.points.slice(half + 1) };
      w.rect('comparison-divider', 6.65, 1.85, 0.03, 4.02, theme.accent);
      w.text('left-label', comparison.leftLabel, 0.8, 1.85, 5.2, 0.9, 26, { bold: true });
      w.points(comparison.leftPoints, 0.84, 2.82, 5.3, { size: 17, gap: comparison.leftPoints.length > 3 ? 0.76 : 1.0, limit: 4 });
      w.text('right-label', comparison.rightLabel, 7.05, 1.85, 5.1, 0.9, 26, { bold: true, color: theme.accent });
      w.points(comparison.rightPoints, 7.09, 2.82, 5.1, { size: 17, gap: comparison.rightPoints.length > 3 ? 0.76 : 1.0, limit: 4 });
      w.text('comparison-message', slide.message, 0.8, 6.05, 11.8, 0.58, 18, { bold: true });
    } else if (slide.layout === 'summary') {
      const length = slide.message.length;
      const long = length > 125;
      const medium = length > 80 && !long;
      w.text('summary-message', slide.message, 0.72, long ? 1.7 : 1.75, 11.6,
        long ? 2.25 : medium ? 1.65 : 1.12, long ? 22 : medium ? 24 : 27, { bold: true });
      w.points(slide.points, 0.78, long ? 4.18 : medium ? 3.65 : 3.2, 11.5,
        { size: long ? 18 : medium ? 19 : 21, gap: long && slide.points.length <= 3 ? 0.75 : long ? 0.58 : medium ? 0.65 : 0.73, limit: 4 });
    } else if (slide.layout === 'case-study') {
      w.rect('case-rule', 0.74, 1.78, 0.95, 0.065, theme.accent2);
      w.text('case-message', slide.message, 0.74, 2.2, 5.5, 2.35, 29, { bold: true });
      w.rect('case-divider', 6.55, 1.9, 0.03, 4.65, theme.accent);
      w.points(slide.points, 7.02, 2.18, 5.35, { size: 19, gap: 0.88, limit: 4 });
      w.source();
    } else {
      const pictured = image({ x: 7.45, y: 1.76, w: 5.15, h: 4.7 });
      const width = pictured ? 6.3 : 11.7;
      w.text('editorial-message', slide.message, 0.74, 1.86, width, 1.4, 27, { bold: true });
      w.rect('editorial-rule', 0.74, 3.5, 0.98, 0.055);
      w.points(slide.points, 0.78, 3.83, width, { size: pictured ? 18 : 20, gap: 0.67, limit: 4 });
      w.source();
    }
    if (slide.layout !== 'photo') w.source(['cover', 'comparison'].includes(slide.layout) ? { y: 6.76, h: 0.24, size: 10 } : undefined);
    return { id: slide.id, title: slide.title, purpose: slide.message,
      section: slide.sectionLabel ?? null, layout: slide.layout,
      background: slide.layout === 'photo' ? theme.ink : undefined,
      notes: slide.notes, sources: slide.sources ?? [], objects: w.objects };
  });
  const spec = { schemaVersion: 1, id: presentationId, title: plan.title, language: plan.language,
    audience: plan.audience, purpose: plan.purpose, durationMinutes: Math.max(5, Math.min(240, plan.slides.length * 2)),
    aspectRatio: '16:9', theme, slides };
  validateSpec(spec, specDir);
  return { spec, missingAssets };
}
