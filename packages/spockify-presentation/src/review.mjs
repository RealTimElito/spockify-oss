import { parseModelJson } from './model.mjs';
import { numericTokens, numericKey, numericValue, isProtocolStatus } from './numeric-evidence.mjs';

const severities = new Set(['critical', 'major', 'minor']);
const luminance = color => {
  const c = color.replace('#', '').match(/../g).map(part => parseInt(part, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const blend = (front, back, opacity) => {
  const channels = color => color.replace('#', '').match(/../g).map(part => parseInt(part, 16));
  const behind = channels(back);
  return channels(front).map((value, index) => Math.round(value * opacity + behind[index] * (1 - opacity)).toString(16).padStart(2, '0')).join('');
};
function textBackground(slide, object, theme) {
  let background = slide.background ?? theme.background;
  for (const previous of slide.objects) {
    if (previous === object) break;
    if (!['shape', 'image'].includes(previous.kind)) continue;
    const coverage = overlap(previous.box, object.box) / (object.box.w * object.box.h);
    if (coverage < 0.95) continue;
    if (previous.kind === 'image') background = null;
    else if (['rect', 'roundRect'].includes(previous.shape)) {
      const transparency = Math.max(0, Math.min(100, previous.transparency ?? 0));
      background = transparency === 0 ? (previous.fill ?? theme.accent)
        : background ? blend(previous.fill ?? theme.accent, background, 1 - transparency / 100) : null;
    }
  }
  return background;
}
const normalizedCopy = value => String(value).toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function audienceCopyIssues(plan, brief = '') {
  const issues = [];
  const seenPoints = new Map();
  const seenTables = new Map();
  const seenCharts = new Map();
  const metaCopy = /\b(?:editable\s+(?:diagram|chart|table|slide)|(?:process\s+)?diagram\s+(?:showing|illustrating)|chart\s+(?:showing|comparing)|risk\s+matrix\s+highlighting|summari[sz]es\s+the|an\s+overview\s+of\s+the|speaker\s+notes|redigerbar(?:t|a)?\s+(?:diagram|tabell|bild)|stödanteckningar|presentationsanteckningar|diagram\s+som\s+visar)\b/i;
  const unsupportedGuarantee = /\b(?:guarantees?\s+(?:security|privacy|compliance|reliability|service quality)|ensure(?:s|d)?\s+(?:\w+\s+){0,3}(?:success|determinism|identical outputs?|data quality|minimal downtime)|ensure(?:s|d)?\s+that\s+only\s+authorized\s+users|prevent(?:s|ed)?\s+(?:accidental\s+)?data leakage|(?:provide|deliver|give|offer|enable)(?:s|d)?\s+full visibility|säkerställ(?:a|er|s)?\s+(?:\w+\s+){0,3}framgång|säkerställer\s+(?:full|total|alltid)|garanterar\s+(?:säkerhet|integritet|efterlevnad))\b/i;
  const assertiveCopy = value => String(value)
    .replace(/\b(?:does not|cannot|never|not)\s+guarantee(?:s|d)?\b|\bno\s+(?:[\w-]+\s+){0,4}guarantee(?:s|d)?\b/gi, '')
    .replace(/\bavoid\s+(?:claiming|saying|stating)\s+(?:[\w-]+\s+){0,5}guarantee(?:s|d)?\b/gi, '');
  const noGuaranteesRequested = /(?:do not invent|avoid|no)\b[^.!?\n]{0,100}\bguarantees?\b/i.test(brief);
  const claimedEvidence = /\b(?:feedback|surveys?|research|studies|interviews?|observations?)\s+(?:shows?|indicates?|suggests?|confirms?|found|demonstrates?)\b/i;
  const assertsEvidence = value => [...String(value).matchAll(new RegExp(claimedEvidence.source, 'gi'))].some(match => {
    const preceding = String(value).slice(0, match.index).split(/[.!?;\n]/).at(-1);
    return !/\b(?:if|provided that)\b[^.!?;\n]{0,120}$/i.test(preceding);
  });
  const limitedWeekdays = /\b(?:three|3)\s+weekdays?\s+(?:per|a)\s+week|\b(?:tre|3)\s+vardagar\s+(?:per|i)\s+vecka/i.test(brief);
  for (const slide of plan.slides) {
    if (limitedWeekdays && !/\b(?:every weekday|varje vardag)\b/i.test(brief)
      && /\b(?:every weekday|varje vardag)\b/i.test([slide.title, slide.message, ...slide.points, slide.notes].join(' ')))
      issues.push({ slideId: slide.id, severity: 'major', problem: 'Slide says every weekday although the brief limits the pilot to three weekdays per week', change: 'State the three-weekday schedule exactly as supplied' });
    if (/^(?:closing|conclusion|recommendation|summary|overview|key observations|next steps|executive summary)$/i.test(slide.title.trim())
      || !['cover', 'section'].includes(slide.layout)
        && /^(?:[\p{L}\p{N}'-]+[\s&–-]+){0,5}(?:overview|context|alternatives|assessment|criteria|implications|diagram|timeline|chart|assumptions|gates|next steps)$/iu.test(slide.title.trim())
      || plan.language === 'sv' && /^(?:nästa steg|rekommendation|sammanfattning|avslutning|översikt|mål och omfattning|budgetöversikt|riskhantering|beslutsflöde|ansvarsfördelning|tidslinje|utvärderingsplan|villkor för godkännande)$/i.test(slide.title.trim()))
      issues.push({ slideId: slide.id, severity: 'major', problem: `Generic slide title does not state its conclusion: ${slide.title}`, change: 'Use a concise title that communicates this slide’s supported finding, decision or action' });
    if (/(?:^|\n)\s*[-•*]\s/.test(slide.message))
      issues.push({ slideId: slide.id, severity: 'major', problem: 'Slide message is a bullet list rather than one audience-facing takeaway', change: 'Write one concise supported sentence; keep distinct evidence in the points' });
    if (slide.table) {
      const key = JSON.stringify(slide.table);
      const previous = seenTables.get(key);
      if (previous) issues.push({ slideId: slide.id, severity: 'major', problem: `Native table duplicates slide ${previous} despite a different slide purpose`, change: 'Use a distinct table that supports this slide’s purpose, or choose a more suitable layout' });
      else seenTables.set(key, slide.id);
    }
    if (slide.chart) {
      const key = JSON.stringify({ type: slide.chart.type, labels: slide.chart.labels, values: slide.chart.values, unit: slide.chart.unit });
      const previous = seenCharts.get(key);
      if (previous) issues.push({ slideId: slide.id, severity: 'major', problem: `Native chart duplicates slide ${previous} despite a different slide purpose`, change: 'Use a distinct supported data comparison or replace this chart with a more suitable layout' });
      else seenCharts.set(key, slide.id);
    }
    if (['architecture', 'process', 'timeline', 'roadmap'].includes(slide.layout) && (slide.message.match(/(?:→|->|⇒|➜)/g) ?? []).length >= 2)
      issues.push({ slideId: slide.id, severity: 'major', problem: 'The slide message repeats diagram stages instead of stating an implication or decision', change: 'Keep stage labels in the native diagram; make the message a concise audience-facing takeaway grounded in the brief' });
    if (/\b(?:failure|fault|outage)\b/i.test(slide.title) && /\b(?:recovery|resilience|fallback)\b/i.test(slide.title)
      && slide.diagram?.nodes?.length) {
      const path = slide.diagram.nodes.join(' ');
      if (!/\b(?:failure|fault|outage|timeout|error|detect|alert)\b/i.test(path)
        || !/\b(?:recover|recovery|retry|fallback|reconcile|restore|manual review)\b/i.test(path))
        issues.push({ slideId: slide.id, severity: 'major', problem: 'Failure and recovery diagram lists components without a failure event and recovery action', change: 'Use native diagram nodes to show a specific failure or detection event followed by retry, fallback, reconciliation or verified recovery' });
    }
    if (['chart', 'table'].includes(slide.layout) && /^(?:(?:a|the|this)\s+)?(?:(?:line|bar|doughnut|native)\s+)?(?:chart|table)\s+(?:of|showing|comparing)\b/i.test(slide.message.trim()))
      issues.push({ slideId: slide.id, severity: 'major', problem: 'The slide message describes a chart or table instead of explaining what the evidence means', change: 'State the supported comparison or decision; keep chart/table identification in labels and notes' });
    if (['risk', 'table'].includes(slide.layout) && /^(?:risktabell|riskmatris|risk table|risk matrix)\s+(?:med|with|of)\b/i.test(slide.message.trim()))
      issues.push({ slideId: slide.id, severity: 'major', problem: 'The slide message names the risk table instead of explaining its decision implication', change: 'State what the risks and responses mean for the decision; leave the table structure in the native object' });
    for (const [field, value] of [['title', slide.title], ['message', slide.message], ...slide.points.map((point, index) => [`point ${index + 1}`, point]),
      ...(slide.table ?? []).flat().map((cell, index) => [`table cell ${index + 1}`, cell]),
      ...Object.entries(slide.comparison ?? {}).flatMap(([side, entries]) => (Array.isArray(entries) ? entries : [entries]).map((entry, index) => [`${side} ${index + 1}`, entry]))]) {
      if (metaCopy.test(value)) issues.push({ slideId: slide.id, severity: 'major', problem: `${field} describes the presentation instead of the subject: ${value.slice(0, 130)}`, change: 'Replace production instructions with a specific audience-facing claim or decision' });
      const asserted = assertiveCopy(value);
      if (unsupportedGuarantee.test(asserted) || noGuaranteesRequested && /\b(?:guarantee(?:s|d|ing)?|zero data loss)\b/i.test(asserted))
        issues.push({ slideId: slide.id, severity: 'major', problem: `${field} makes an unqualified guarantee: ${value.slice(0, 130)}`, change: 'Remove the guarantee or state the supported scope and conditions' });
      if (brief && !slide.sources?.length && assertsEvidence(value) && !claimedEvidence.test(brief))
        issues.push({ slideId: slide.id, severity: 'major', problem: `${field} asserts evidence absent from the supplied brief: ${value.slice(0, 130)}`, change: 'Remove the unsupported evidence claim or replace it with a clearly proposed action' });
    }
    if (unsupportedGuarantee.test(assertiveCopy(slide.notes)))
      issues.push({ slideId: slide.id, severity: 'major', problem: `notes make an unqualified guarantee: ${slide.notes.slice(0, 130)}`, change: 'Explain what the check can detect without promising a guaranteed outcome' });
    if (plan.language === 'sv' && /^(?:source|sources|overview|executive summary|recommendation|next steps|implementation path|roadmap)$/i.test(slide.title.trim())) {
      issues.push({ slideId: slide.id, severity: 'major', problem: `English section title in Swedish presentation: ${slide.title}`, change: 'Use a natural Swedish title that communicates this slide’s purpose' });
    }
    if (plan.language === 'sv') {
      const visible = [slide.title, slide.message, ...slide.points,
        ...(slide.table ?? []).flat(), ...(slide.diagram?.nodes ?? []),
        slide.comparison?.leftLabel, slide.comparison?.rightLabel,
        ...(slide.comparison?.leftPoints ?? []), ...(slide.comparison?.rightPoints ?? [])];
      for (const value of visible.filter(item => typeof item === 'string')) {
        const role = value.match(/\b(?:[A-Z][a-z]+\s+){1,3}(?:Lead|Manager|Owner)\b/);
        if (role) issues.push({ slideId: slide.id, severity: 'major', problem: `Untranslated English role in Swedish visible text: ${role[0]}`, change: 'Use a natural Swedish role name consistently in all visible slide text' });
      }
    }
    const message = normalizedCopy(slide.message);
    if (message && slide.points.some(point => normalizedCopy(point) === message)) issues.push({ slideId: slide.id, severity: 'minor', problem: 'A point repeats the slide message verbatim', change: 'Use the point to add evidence, implication or a distinct action' });
    for (const point of slide.points) {
      const key = normalizedCopy(point);
      if (key.length < 24) continue;
      const previous = seenPoints.get(key);
      if (previous && previous !== slide.id) issues.push({ slideId: slide.id, severity: 'minor', problem: `Point repeats slide ${previous}: ${point.slice(0, 130)}`, change: 'Consolidate the point or add a new implication' });
      else seenPoints.set(key, slide.id);
    }
  }
  return issues;
}

function parseIssues(content, slideIds, stage) {
  const parsed = parseModelJson(content);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.issues)) throw new Error(`${stage} review did not return issues array`);
  return parsed.issues.map((item, index) => {
    if (!item || !slideIds.includes(item.slideId) || !severities.has(item.severity) || typeof item.problem !== 'string' || typeof item.change !== 'string') throw new Error(`${stage} review issue ${index + 1} invalid`);
    return { slideId: item.slideId, severity: item.severity, problem: item.problem.slice(0, 700), change: item.change.slice(0, 700) };
  });
}

export async function editorialReview(model, brief, plan, onStep = () => {}) {
  const receipts = [];
  const issues = [];
  const ids = plan.slides.map(slide => slide.id);
  const schema = `Return ONLY JSON {"issues":[{"slideId":"one of the supplied ids","severity":"critical|major|minor","problem":"specific text and finding","change":"concrete correction"}]}. Do not invent problems. If none, return {"issues":[]}.`;
  const overview = await model.complete([{ role: 'system', content: `You are an independent presentation editor. Check the full story for narrative coherence, repeated claims, contradictions, audience fit, language consistency and whether the original request is answered. Titles and messages must make useful audience-facing claims, not explain the slide format. For Swedish, check titles, labels, points and notes for untranslated English and unnatural phrasing. Flag unsupported promises and generic recommendations. ${schema}` },
    { role: 'user', content: `Original request:\n${brief}\n\nNarrative: ${plan.narrative}\nSlides: ${JSON.stringify(plan.slides.map(slide => ({ id: slide.id, title: slide.title, message: slide.message, layout: slide.layout, points: slide.points, notes: slide.notes, sources: slide.sources, comparison: slide.comparison, chart: slide.chart, table: slide.table, diagram: slide.diagram })))}` }], { maxTokens: 1600, temperature: 0 });
  receipts.push({ scope: 'narrative', ...overview.receipt });
  issues.push(...parseIssues(overview.content, ids, 'editorial narrative'));
  onStep('narrative');
  for (const slide of plan.slides) {
    const response = await model.complete([{ role: 'system', content: `You are an independent presentation proofreader. Check grammar, spelling, Swedish/English terminology, unsupported factual and numerical claims, internal consistency, audience appropriateness, citation visibility and whether speaker notes support the slide. Judge deck-wide requirements against the deck layout list, not against every individual slide; do not demand a chart on a closing slide when another slide already contains it. For Swedish, explicitly proofread grammatical agreement and spelling in every visible table cell and diagram node, and cite the exact faulty phrase with its correction. Find copy that describes the slide, diagram, chart, editability or speaker notes instead of stating a useful takeaway. Check whether chart messages explain the data's implication. Flag repeated messages or points, untranslated labels in Swedish and unsupported guarantees. A chart without a verifiable source is major. For a comparison slide, the comparison object contains the rendered left and right columns; points may not be rendered. ${schema}` },
      { role: 'user', content: `Original request:\n${brief}\n\nDeck layouts and native chart placement: ${JSON.stringify(plan.slides.map(item => ({ id: item.id, layout: item.layout, chart: Boolean(item.chart) })))}\n\nSlide to proofread:\n${JSON.stringify(slide)}` }], { maxTokens: 2200, temperature: 0 });
    receipts.push({ scope: slide.id, ...response.receipt });
    issues.push(...parseIssues(response.content, [slide.id], 'editorial slide'));
    onStep(slide.id);
  }
  const chartSlideIds = plan.slides.filter(slide => slide.layout === 'chart' && slide.chart).map(slide => slide.id);
  const contradictedIssues = issues.filter(issue => {
    const slide = plan.slides.find(item => item.id === issue.slideId);
    if (!slide) return false;
    if (slide.notes?.trim() && /\b(?:lacks|missing|no|absent)\b[^.!?]{0,40}\bspeaker notes\b|\bspeaker notes\b[^.!?]{0,40}\b(?:missing|absent)\b/i.test(issue.problem)) return true;
    return Boolean(slide.sources?.length && /\b(?:citation|source)\b/i.test(issue.problem)
      && /\b(?:lacks|missing|absent|no visible|not visible|not displayed|only in (?:the )?notes)\b/i.test(issue.problem)
      && !/\b(?:wrong|incorrect|truncated|mismatched|unsupported)\b/i.test(issue.problem));
  });
  const dismissedIssues = issues.filter(issue => chartSlideIds.length && !chartSlideIds.includes(issue.slideId)
    && /\b(?:missing|does not include|lacks|absent|required)\b/i.test(issue.problem)
    && /\bchart\b/i.test(issue.problem)
    && !new RegExp(`\\bslide\\s*${plan.slides.findIndex(slide => slide.id === issue.slideId) + 1}\\b[^.!?\\n]{0,80}\\bchart\\b`, 'i').test(brief));
  return { issues: issues.filter(issue => !dismissedIssues.includes(issue) && !contradictedIssues.includes(issue)), dismissedIssues: [
    ...dismissedIssues.map(issue => ({ ...issue, reason: `Deck-wide chart requirement is fulfilled on slide ${chartSlideIds.join(', ')}` })),
    ...contradictedIssues.filter(issue => !dismissedIssues.includes(issue)).map(issue => ({ ...issue,
      reason: /speaker notes/i.test(issue.problem) ? 'The persisted slide has speaker notes' : 'The persisted slide has a rendered source line' })),
  ],
    receipt: { provider: receipts[0]?.provider, model: receipts[0]?.model, endpoint: receipts[0]?.endpoint, calls: receipts } };
}

export async function visualReview(model, plan, pngFiles, spec, onStep = () => {}) {
  if (pngFiles.length !== plan.slides.length) throw new Error('Visual review requires every rendered slide image');
  const reviews = [];
  for (const [index, slide] of plan.slides.entries()) {
    const system = `You are an independent presentation art director reviewing a real rendered slide image. Inspect actual pixels for clipping, overlaps, bounds, readability, contrast, alignment, hierarchy, typography, wrapping, diagram relations, misleading charts, repetition and whether the visual supports the slide message. The slide's native diagram nodes are labels, not chart data. Return ONLY JSON {"issues":[{"slideId":"${slide.id}","severity":"critical|major|minor","problem":"specific visible location and evidence","change":"concrete feasible specification correction"}]}. Report only problems actually visible in the image. A clipping fix should shorten text, reduce font size or enlarge its box; it should not increase font size or shrink its box. If no visible issue, return {"issues":[]}.`;
    const objects = spec?.slides[index]?.objects.map(object => ({ id: object.id, kind: object.kind, text: object.text ?? null, box: object.box })) ?? [];
    const result = await model.complete([{ role: 'system', content: system }, { role: 'user', content: `Slide ${index + 1}: ${slide.title}\nLayout: ${slide.layout}\nIntended message: ${slide.message}\nNative objects: ${JSON.stringify(objects)}\nInspect the attached rendered slide image.` }], { images: [pngFiles[index]], maxTokens: 1400, temperature: 0 });
    reviews.push({ slideId: slide.id, issues: parseIssues(result.content, [slide.id], 'visual'), receipt: result.receipt, image: pngFiles[index] });
    onStep(slide.id);
  }
  return { reviews, issues: reviews.flatMap(review => review.issues) };
}

export function deterministicReview(plan, spec, checks, brief = '', rendered = null) {
  const issues = audienceCopyIssues(plan, brief);
  const renderedMatches = new Set(rendered?.matchedIds ?? []);
  for (const [index, slide] of spec.slides.entries()) {
    const textObjects = slide.objects.filter(object => object.kind === 'text');
    const planned = plan.slides[index];
    const visibleWords = slide.objects.flatMap(object => object.kind === 'text' ? [object.text]
      : object.kind === 'table' ? object.rows.flat() : object.kind === 'chart' ? object.series.flatMap(series => series.labels) : [])
      .join(' ').match(/\p{L}[\p{L}\p{N}'’-]*/gu)?.length ?? 0;
    if (visibleWords > 160) issues.push({ slideId: slide.id, severity: 'major', problem: `Slide has ${visibleWords} visible words and is too dense for projection`, change: 'Keep one takeaway and move secondary detail into speaker notes or another slide' });
    else if (visibleWords > 110) issues.push({ slideId: slide.id, severity: 'minor', problem: `Slide has ${visibleWords} visible words and may be too dense`, change: 'Shorten visible copy and retain detail in speaker notes' });
    const alignedPoints = planned?.layout === 'comparison' ? [] : textObjects.filter(object => /-point-\d+$/.test(object.id));
    if (alignedPoints.length > 1 && Math.max(...alignedPoints.map(object => object.box.x)) - Math.min(...alignedPoints.map(object => object.box.x)) > 0.18)
      issues.push({ slideId: slide.id, severity: 'major', problem: 'Bullet text has inconsistent left alignment', change: 'Align bullet text boxes to one left edge' });
    for (const object of slide.objects) {
      if (object.kind === 'text' && object.size < 10) issues.push({ slideId: slide.id, severity: 'major', problem: `${object.id} font ${object.size}pt is too small`, change: 'Increase text size and shorten content' });
      if (object.kind === 'text') {
        const capacity = Math.max(100, object.box.w * object.box.h * object.size * 0.53);
        if (!renderedMatches.has(object.id) && object.text.length > capacity) issues.push({ slideId: slide.id, severity: object.text.length > capacity * 1.5 ? 'major' : 'minor', problem: `${object.id} may overflow its box`, change: 'Shorten text or enlarge its box' });
      }
      if (object.kind === 'text') {
        const background = textBackground(slide, object, spec.theme);
        if (background && contrast(object.color ?? spec.theme.ink, background) < (object.size >= 24 ? 3 : 4.5))
          issues.push({ slideId: slide.id, severity: 'major', problem: `${object.id} has insufficient text/background contrast`, change: 'Choose a higher contrast text color' });
      }
      if (object.kind === 'table' && object.fontSize < 12)
        issues.push({ slideId: slide.id, severity: 'major', problem: `${object.id} table text ${object.fontSize}pt is too small`, change: 'Reduce rows or split the table instead of shrinking text' });
    }
    for (let a = 0; a < textObjects.length; a++) for (let b = a + 1; b < textObjects.length; b++) {
      if (overlap(textObjects[a].box, textObjects[b].box) > 0.03) issues.push({ slideId: slide.id, severity: 'major', problem: `${textObjects[a].id} overlaps ${textObjects[b].id}`, change: 'Separate text boxes' });
    }
    for (const text of textObjects) for (const native of slide.objects.filter(object => ['chart', 'table'].includes(object.kind))) {
      if (overlap(text.box, native.box) > 0.03)
        issues.push({ slideId: slide.id, severity: 'major', problem: `${text.id} overlaps native ${native.kind} ${native.id}`, change: 'Move or shorten the editable text so the native chart or table remains readable' });
    }
    if (slide.sources?.join(' · ').length > 242) issues.push({ slideId: slide.id, severity: 'major', problem: 'Visible source line is truncated', change: 'Shorten citation labels or split them across the slide' });
    if (brief) {
      const sourceBrief = brief.replace(/https?:\/\/[^\s)]+/g, '').replace(/\b\d{1,2}[- ]?(?:slides?|bilder?)\b/gi, '');
      const originalNumbers = numericTokens(sourceBrief).map(numericKey);
      const planSlide = planned;
      for (const sentence of [planSlide.title, planSlide.message, ...planSlide.points, planSlide.notes].flatMap(value => String(value).split(/[!?\n]/)).map(value => value.replace(/\b\d[\uFE0F]?\u20E3/g, '').replace(/\b(?:phase|step|stage|fas|steg|etapp)\s+\d{1,2}\b/gi, '').replace(/(?:^|\s)\d{1,2}[.)]\s+/g, ' '))) {
        const numbers = numericTokens(sentence).filter(value => !isProtocolStatus(value, sentence));
        if (numbers.some(value => !originalNumbers.includes(numericKey(value)) && !originalNumbers.some(input => Number(input) === Number(numericKey(value)))) && !/hypothetical|illustrative|proposed|example|target|fiktiv|illustrativ|föreslagen|mål/i.test(sentence)) {
          issues.push({ slideId: slide.id, severity: 'major', problem: `Unqualified number in model-authored text: ${sentence.trim().slice(0, 120)}`, change: 'Remove the unsupported number or visibly label it as a hypothetical proposal' });
        }
      }
    }
    if (slide.objects.length === 0) issues.push({ slideId: slide.id, severity: 'critical', problem: 'Slide has no objects', change: 'Add content' });
    if (planned.chart && !slide.objects.some(object => object.kind === 'chart')) issues.push({ slideId: slide.id, severity: 'critical', problem: 'Planned chart missing', change: 'Restore native chart' });
    for (const chart of slide.objects.filter(object => object.kind === 'chart')) {
      if (!planned.chart || chart.chartType !== planned.chart.type || chart.series.length !== 1
        || chart.series[0].name !== planned.chart.unit
        || JSON.stringify(chart.series[0].labels) !== JSON.stringify(planned.chart.labels)
        || JSON.stringify(chart.series[0].values) !== JSON.stringify(planned.chart.values))
        issues.push({ slideId: slide.id, severity: 'critical', problem: `${chart.id} rendered chart data differs from the saved plan`, change: 'Rebuild the editable chart from verified plan labels, values and unit' });
      if (brief) {
        const supplied = numericTokens(brief.replace(/https?:\/\/[^\s)]+/g, '').replace(/\b\d{1,2}[- ]?(?:slides?|bilder?)\b/gi, '')).map(numericValue);
        if (chart.series.some(series => series.values.some(value => !supplied.some(input => Math.abs(input - value) <= Math.max(0.01, Math.abs(input) * 0.002)))))
          issues.push({ slideId: slide.id, severity: 'critical', problem: `${chart.id} contains chart values absent from the supplied brief`, change: 'Use only verified source values in the editable chart' });
      }
    }
    for (const table of slide.objects.filter(object => object.kind === 'table')) {
      if (!planned.table || JSON.stringify(table.rows) !== JSON.stringify(planned.table))
        issues.push({ slideId: slide.id, severity: 'critical', problem: `${table.id} rendered table cells differ from the saved plan`, change: 'Rebuild the editable table from verified plan cells' });
    }
  }
  if (checks.slideCount !== spec.slides.length || checks.noteCount !== spec.slides.length) throw new Error('Rendered slide/notes count mismatch');
  return issues;
}
