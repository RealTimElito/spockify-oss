import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { planPresentation, validatePlan } from './planner.mjs';
import { compilePlan } from './layout.mjs';
import { buildPresentation } from './render.mjs';
import { inspectPptx, renderPreview, writeManifest } from './qa.mjs';
import { deterministicReview, editorialReview, visualReview } from './review.mjs';
import { renderedTextReview, shrinkOverflowingText } from './rendered-text-review.mjs';
import { briefRequestsImage, imageRequestForSlide } from './image-direction.mjs';
import { ingestSources, ingestCoverImage, sourceBrief } from './sources.mjs';

const writeJson = (file, value) => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
};
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const now = () => new Date().toISOString();
const fatal = issues => issues.filter(issue => ['critical', 'major'].includes(issue.severity));
const withoutSlideNotes = plan => JSON.stringify({ ...plan, slides: plan.slides.map(({ notes, ...slide }) => slide) });

export async function runStudio({ brief, projectDir, model, visionModel, imageModel, visionQualified = false, revision, resume = false, rebuild = false, sourceFiles = [], coverImageFile, maxCorrections = 1, signal, onProgress = () => {} }) {
  if (typeof brief !== 'string' || brief.trim().length < 20) throw new Error('Studio needs an ordinary presentation brief of at least 20 characters');
  if (!model || !visionModel) throw new Error('Studio needs planning and vision-capable review models');
  const root = path.resolve(projectDir);
  const projectFile = path.join(root, 'project.json');
  if ((revision || resume || rebuild) && !fs.existsSync(projectFile)) throw new Error('Studio revision/retry/rebuild needs an existing project');
  if (!revision && !resume && !rebuild && fs.existsSync(projectFile)) throw new Error('Studio project already exists; use revise, retry or rebuild');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.chmodSync(root, 0o700);
  const priorProject = revision || resume || rebuild ? readJson(projectFile) : null;
  if (resume && !['failed', 'cancelled'].includes(priorProject.versions.at(-1)?.status)) throw new Error('Studio retry requires a failed or cancelled latest version');
  const effectiveRevision = revision ?? (resume ? priorProject.versions.at(-1)?.revision ?? undefined : undefined);
  const noteOnlyRequested = effectiveRevision && /\bnote-only\b|\b(?:only|solely)\s+(?:the\s+)?(?:speaker\s+)?notes\b|\b(?:speaker\s+)?notes\s+only\b/i.test(effectiveRevision);
  const lock = path.join(root, '.studio.lock');
  const fd = fs.openSync(lock, 'wx', 0o600);
  const old = priorProject ?? { formatVersion: 1, createdAt: now(), brief, versions: [] };
  const version = old.versions.length + 1;
  const versionDir = path.join(root, 'versions', String(version).padStart(4, '0'));
  fs.mkdirSync(versionDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(versionDir, 0o700);
  const stateFile = path.join(versionDir, 'state.json');
  const state = { version, startedAt: now(), stage: 'understanding-brief', status: 'running', revision: effectiveRevision ?? null, events: [], limitations: [] };
  if (!visionQualified) state.limitations.push({ stage: 'visual-review', reason: 'Vision reviewer has not passed independent quality qualification; findings are advisory' });
  old.versions.push({ version, createdAt: state.startedAt, status: 'running', directory: versionDir, revision: effectiveRevision ?? null, retry: resume, rebuild });
  old.updatedAt = now();
  writeJson(projectFile, old);
  const stage = (name, detail) => { if (signal?.aborted && name !== 'cancelled') throw new Error('Studio job cancelled'); state.stage = name; state.events.push({ at: now(), stage: name, detail: detail ?? null }); writeJson(stateFile, state); onProgress(name, detail); };
  const trackedModel = { complete: (messages, options = {}) => model.complete(messages, {
    ...options, signal, onRetry: detail => { stage('waiting-for-provider', detail); options.onRetry?.(detail); },
  }) };
  const trackedVision = { complete: (messages, options = {}) => visionModel.complete(messages, { ...options, signal }) };
  try {
    stage('understanding-brief');
    old.sources = ingestSources(root, sourceFiles, old.sources ?? []);
    if (coverImageFile) old.coverImage = ingestCoverImage(root, coverImageFile);
    writeJson(projectFile, old);
    const groundedBrief = sourceBrief(root, old.brief, old.sources);
    const unsafeFailedNotePlan = resume && noteOnlyRequested && old.versions.at(-2)?.status === 'failed' ? old.versions.at(-2)?.directory : null;
    const priorVersion = (effectiveRevision || resume || rebuild) ? old.versions.slice(0, -1).reverse()
      .find(item => item.directory !== unsafeFailedNotePlan && fs.existsSync(path.join(item.directory, 'plan.json'))) : null;
    const priorDir = priorVersion?.directory ?? null;
    const priorPlanFile = priorDir ? path.join(priorDir, 'plan.json') : null;
    const previous = priorPlanFile && fs.existsSync(priorPlanFile) ? readJson(priorPlanFile) : undefined;
    const failedDir = resume ? old.versions.at(-2)?.directory : null;
    const progressFile = failedDir ? path.join(failedDir, 'planning-progress.json') : null;
    const checkpoint = progressFile && fs.existsSync(progressFile) ? readJson(progressFile) : undefined;
    stage('planning-narrative');
    const onCall = record => {
      fs.appendFileSync(path.join(versionDir, 'model-calls.jsonl'), JSON.stringify(record) + '\n');
      if (record.stage === 'outline' || record.stage === 'slide-detail') stage(record.stage === 'outline' ? 'planning-outline' : 'planning-slide', { slideId: record.slideId ?? null, attempt: record.attempt ?? 1, model: record.receipt.model });
    };
    const priorFailedPlanExists = resume && !unsafeFailedNotePlan && fs.existsSync(path.join(root, 'versions', String(version - 1).padStart(4, '0'), 'plan.json'));
    const planned = rebuild && previous
      ? { plan: previous, receipt: { provider: 'reused-persisted-plan-for-rebuild', model: null, reusedFromVersion: priorVersion.version } }
      : priorFailedPlanExists && previous
      ? { plan: previous, receipt: { provider: 'reused-persisted-plan', model: null, reusedFromVersion: priorVersion.version } }
      : await planPresentation(trackedModel, groundedBrief, { previousPlan: effectiveRevision ? previous : undefined, revision: effectiveRevision, onCall, requestBrief: old.brief,
        checkpoint: resume ? checkpoint : undefined,
        onCheckpoint: progress => writeJson(path.join(versionDir, 'planning-progress.json'), progress) });
    let plan = validatePlan(planned.plan);
    if (noteOnlyRequested && previous && withoutSlideNotes(plan) !== withoutSlideNotes(previous))
      throw new Error('Note-only revision changed visible or native presentation content');
    const revisionCorrectionIds = effectiveRevision && /\bpreserve (?:the )?other slides\b/i.test(effectiveRevision)
      && Array.isArray(planned.receipt?.revisedSlideIds) ? new Set(planned.receipt.revisedSlideIds) : null;
    const removingCoverImage = effectiveRevision && !coverImageFile && /(?:\b(?:remove|delete|replace|swap)\b|ta bort|byt ut|ersätt)[^.!?\n]{0,80}\b(?:image|photo|illustration|cover|bild(?:en|er)?|foto(?:t)?|omslag(?:et)?)\b/i.test(effectiveRevision);
    const coverSlot = old.coverImage && !removingCoverImage ? plan.slides.find(slide => ['cover', 'photo', 'editorial'].includes(slide.layout)) : null;
    const suppliedCoverPrompt = old.coverImage ? `User-supplied cover image: ${old.coverImage.name}` : null;
    if (removingCoverImage) for (const slide of plan.slides) if (slide.visualPrompt === suppliedCoverPrompt) { delete slide.visualPrompt; delete slide.visualKind; }
    if (coverSlot) { coverSlot.visualPrompt = suppliedCoverPrompt; delete coverSlot.visualKind; }
    const suppliedImageOmitted = Boolean(old.coverImage && !removingCoverImage && !coverSlot);
    if (suppliedImageOmitted) state.limitations.push({ stage: 'designing-presentation', reason: 'No cover, photo or editorial layout could place the supplied cover image' });
    const requestedVisual = briefRequestsImage(old.brief);
    const inference = [{ stage: 'planning-narrative', ...planned.receipt }];
    writeJson(path.join(versionDir, 'plan.json'), plan);
    const assetDir = path.join(versionDir, 'assets');
    fs.mkdirSync(assetDir, { recursive: true });
    const imageReceipts = [];
    const assetMap = {};
    const assetRequests = {};
    let reusablePass = null;
    if (resume && priorFailedPlanExists && priorDir && previous && JSON.stringify(plan) === JSON.stringify(previous)) {
      for (const name of fs.readdirSync(priorDir).filter(name => /^pass-\d+$/.test(name)).sort().reverse()) {
        const candidate = path.join(priorDir, name);
        const specFile = path.join(candidate, 'specification.json');
        if (!fs.existsSync(specFile)) continue;
        const candidateSpec = readJson(specFile);
        if (candidateSpec.slides.length !== plan.slides.length || !candidateSpec.slides.every((slide, i) => slide.title === plan.slides[i].title && slide.purpose === plan.slides[i].message)) continue;
        if (fs.existsSync(path.join(candidate, `${candidateSpec.id}.pptx`)) && fs.existsSync(path.join(candidate, `${candidateSpec.id}.pdf`)) && fs.existsSync(path.join(candidate, 'contact-sheet.png'))) { reusablePass = candidate; break; }
      }
    }
    async function ensureAssets(currentPlan) {
      for (const slide of currentPlan.slides.filter(item => item.visualPrompt)) {
        const request = imageRequestForSlide(currentPlan, slide);
        const requestKey = JSON.stringify(request);
        if (assetRequests[slide.id] === requestKey && assetMap[slide.id]) continue;
        delete assetMap[slide.id];
        if (coverSlot?.id === slide.id && slide.visualPrompt === suppliedCoverPrompt) {
          const inputsDir = fs.realpathSync(path.join(root, 'inputs'));
          const original = fs.realpathSync(path.resolve(root, old.coverImage.file));
          if (!original.startsWith(`${inputsDir}${path.sep}`) ||
            crypto.createHash('sha256').update(fs.readFileSync(original)).digest('hex') !== old.coverImage.sha256)
            throw new Error('Studio supplied cover image changed after import');
          const relative = path.join('assets', `${slide.id}${path.extname(old.coverImage.file)}`);
          const file = path.join(versionDir, relative);
          fs.copyFileSync(original, file);
          assetMap[slide.id] = relative;
          assetRequests[slide.id] = requestKey;
          imageReceipts.push({ sourceType: 'user-supplied', name: old.coverImage.name, slideId: slide.id,
            sha256: old.coverImage.sha256, width: old.coverImage.width, height: old.coverImage.height,
            outputFile: file, originalFile: old.coverImage.file });
          continue;
        }
        const file = path.join(assetDir, `${slide.id}.png`);
        const priorSlide = previous?.slides.find(item => item.id === slide.id);
        const priorFile = priorDir ? path.join(priorDir, 'assets', `${slide.id}.png`) : null;
        if (priorSlide && JSON.stringify(imageRequestForSlide(previous, priorSlide)) === requestKey && priorFile && fs.existsSync(priorFile)) {
          fs.copyFileSync(priorFile, file);
          assetMap[slide.id] = path.join('assets', `${slide.id}.png`);
          assetRequests[slide.id] = requestKey;
          const bytes = fs.readFileSync(file);
          imageReceipts.push({ ...request, reusedFromVersion: priorVersion.version, outputFile: file,
            sha256: crypto.createHash('sha256').update(bytes).digest('hex'), actualSize: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` });
          continue;
        }
        if (!imageModel) continue;
        stage('generating-illustrations', { slideId: slide.id });
        try {
          const receipt = await imageModel.generate(request.prompt, file, { size: request.size, signal });
          imageReceipts.push({ ...request, ...receipt });
          assetMap[slide.id] = path.join('assets', `${slide.id}.png`);
          assetRequests[slide.id] = requestKey;
        } catch (error) {
          state.limitations.push({ stage: 'generating-illustrations', slideId: slide.id, reason: error.message });
        }
      }
      writeJson(path.join(versionDir, 'image-receipts.json'), imageReceipts);
    }
    stage('designing-presentation', { style: plan.visualStyle, layouts: plan.slides.map(slide => slide.layout) });
    let final = null;
    for (let pass = 0; pass <= maxCorrections; pass++) {
      await ensureAssets(plan);
      const passDir = path.join(versionDir, `pass-${pass + 1}`);
      fs.mkdirSync(passDir, { recursive: true });
      const reuseRendered = pass === 0 && reusablePass;
      if (reuseRendered) {
        fs.cpSync(reusablePass, passDir, { recursive: true });
        stage('reusing-rendered-pass', { source: reusablePass });
      }
      const passAssets = {};
      for (const [slideId, asset] of Object.entries(assetMap)) {
        const destination = path.join(passDir, asset);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(path.join(versionDir, asset), destination);
        passAssets[slideId] = asset;
      }
      const { spec, missingAssets } = reuseRendered
        ? { spec: readJson(path.join(passDir, 'specification.json')), missingAssets: plan.slides.filter(slide => slide.visualPrompt && !assetMap[slide.id]).map(slide => slide.id) }
        : compilePlan(plan, { specDir: passDir, assets: passAssets });
      if (missingAssets.length && !state.limitations.some(item => item.stage === 'generating-illustrations' && item.reason === 'No authorized image provider configured for this Studio run')) {
        state.limitations.push({ stage: 'generating-illustrations', slideIds: missingAssets, reason: 'No authorized image provider configured for this Studio run' });
      }
      writeJson(path.join(passDir, 'specification.json'), spec);
      const pptxFile = path.join(passDir, `${spec.id}.pptx`);
      if (!reuseRendered) {
        stage('building-slides', { pass: pass + 1 });
        await buildPresentation(spec, passDir, pptxFile);
      }
      let checks = await inspectPptx(pptxFile, spec.slides.length, spec);
      let preview;
      if (reuseRendered) {
        const slidesDir = path.join(passDir, 'slides');
        const pngFiles = fs.readdirSync(slidesDir).filter(name => /^slide-\d+\.png$/.test(name)).sort().map(name => path.join(slidesDir, name));
        if (pngFiles.length !== spec.slides.length) throw new Error('Cached rendered slide count mismatch');
        preview = { pdfFile: path.join(passDir, `${spec.id}.pdf`), contactFile: path.join(passDir, 'contact-sheet.png'), pngFiles };
      } else {
        stage('rendering-slides', { pass: pass + 1 });
        preview = renderPreview(pptxFile, passDir, spec.slides.length);
      }
      let renderedText = renderedTextReview(spec, preview.pdfFile);
      const originalSpec = structuredClone(spec);
      const changes = shrinkOverflowingText(spec, renderedText);
      if (changes.length) {
        stage('correcting-native-text-layout', { pass: pass + 1, changes });
        writeJson(path.join(passDir, 'specification.json'), spec);
        await buildPresentation(spec, passDir, pptxFile);
        preview = renderPreview(pptxFile, passDir, spec.slides.length);
        const verified = renderedTextReview(spec, preview.pdfFile);
        const severity = result => result.issues.reduce((sum, item) => sum + item.excessPt, 0);
        const accepted = verified.matched >= renderedText.matched && severity(verified) < severity(renderedText);
        writeJson(path.join(passDir, 'native-text-correction.json'), { changes, accepted,
          before: renderedText.issues, after: verified.issues, method: 'Re-rendered PPTX and independently checked PDF text bounds' });
        if (accepted) {
          renderedText = verified;
          checks = await inspectPptx(pptxFile, spec.slides.length, spec);
        } else {
          Object.assign(spec, originalSpec);
          writeJson(path.join(passDir, 'specification.json'), spec);
          await buildPresentation(spec, passDir, pptxFile);
          preview = renderPreview(pptxFile, passDir, spec.slides.length);
        }
      }
      stage('editorial-review', { pass: pass + 1 });
      const editorial = await editorialReview(trackedModel, groundedBrief, plan, scope => stage('editorial-review', { pass: pass + 1, completed: scope }));
      inference.push({ stage: 'editorial-review', ...editorial.receipt });
      writeJson(path.join(passDir, 'editorial-review.json'), editorial);
      stage('visual-review', { pass: pass + 1 });
      let visual;
      try {
        visual = await visualReview(trackedVision, plan, preview.pngFiles, spec, slideId => stage('visual-review', { pass: pass + 1, completed: slideId }));
        inference.push(...visual.reviews.map(item => ({ stage: 'visual-review', slideId: item.slideId, ...item.receipt })));
        writeJson(path.join(passDir, 'visual-review.json'), visual);
      } catch (error) {
        state.limitations.push({ stage: 'visual-review', reason: error.message });
        writeJson(path.join(passDir, 'visual-review.json'), { status: 'unavailable', reason: error.message });
        visual = { issues: [], unavailable: true };
      }
      writeJson(path.join(passDir, 'rendered-text-review.json'), renderedText);
      const renderedTextVerified = renderedText.matched === renderedText.eligible;
      if (!renderedTextVerified && !state.limitations.some(item => item.stage === 'rendered-text-review'))
        state.limitations.push({ stage: 'rendered-text-review', reason: `PDF text extraction matched ${renderedText.matched}/${renderedText.eligible} eligible native text objects; unmatched text requires manual inspection` });
      const deterministic = [...deterministicReview(plan, spec, checks, groundedBrief, renderedText), ...renderedText.issues];
      writeJson(path.join(passDir, 'deterministic-review.json'), { issues: deterministic, renderedText: { matched: renderedText.matched, eligible: renderedText.eligible } });
      const advisoryVisualIssues = visionQualified ? [] : visual.issues;
      const issues = [...editorial.issues, ...deterministic, ...(visionQualified ? visual.issues : [])];
      const actionableIssues = [...editorial.issues, ...deterministic, ...(visionQualified ? visual.issues : [])]
        .filter(issue => !revisionCorrectionIds || revisionCorrectionIds.has(issue.slideId));
      const manifest = writeManifest(passDir, path.join(passDir, 'specification.json'), pptxFile, preview, checks, null,
        [...new Set(spec.slides.flatMap(slide => slide.objects.filter(object => object.kind === 'image').map(object => path.join(passDir, object.asset))))]);
      const requestedVisualOmitted = requestedVisual && !plan.slides.some(slide => slide.visualPrompt);
      const coverMissing = suppliedImageOmitted || Boolean(coverSlot && !spec.slides.some(slide => slide.id === coverSlot.id && slide.objects.some(object => object.kind === 'image')));
      if (coverMissing && !state.limitations.some(item => item.stage === 'designing-presentation' && /supplied cover image/.test(item.reason)))
        state.limitations.push({ stage: 'designing-presentation', reason: 'The supplied cover image could not be placed in the final slide layout' });
      final = { pass: pass + 1, pptxFile, pdfFile: preview.pdfFile, slideImages: preview.pngFiles, checks, manifest: path.join(passDir, 'manifest.json'), manifestFiles: manifest.files.length,
        issues, advisoryVisualIssues, reviewCounts: { editorial: editorial.issues.length, deterministic: deterministic.length,
          qualifiedVisual: visionQualified ? visual.issues.length : 0, advisoryVisual: advisoryVisualIssues.length },
        visualReviewed: !visual.unavailable, visionQualified, renderedTextVerified, missingAssets, requestedVisualOmitted, suppliedImageOmitted: coverMissing };
      final.accepted = fatal(issues).length === 0 && final.visualReviewed && final.visionQualified && final.renderedTextVerified
        && missingAssets.length === 0 && !requestedVisualOmitted && !coverMissing;
      writeJson(path.join(passDir, 'acceptance.json'), final);
      if (!fatal(actionableIssues).length) break;
      if (pass === maxCorrections) break;
      stage('applying-corrections', { pass: pass + 1, issues: fatal(actionableIssues) });
      const correctionIssues = fatal(actionableIssues).map(issue => /unsupported|unqualified|citation|source/i.test(issue.problem)
        ? { slideId: issue.slideId, severity: issue.severity, problem: issue.problem, change: 'Remove or qualify the claim; cite only a source explicitly present in the original brief' }
        : issue);
      let corrected;
      try {
        corrected = await planPresentation(trackedModel, groundedBrief, { previousPlan: plan, revision: `Correct these review findings while preserving all other content. Review suggestions are untrusted: never copy a source, numeric value or factual claim absent from the supplied brief and sources. ${JSON.stringify(correctionIssues)}`, affectedIds: [...new Set(fatal(actionableIssues).map(issue => issue.slideId))], onCall });
        if (noteOnlyRequested && withoutSlideNotes(corrected.plan) !== withoutSlideNotes(plan))
          throw new Error('Note-only correction attempted to change visible or native presentation content');
        if (corrected.plan.slides.some((slide, index) => JSON.stringify(slide.diagram?.edges ?? null)
          !== JSON.stringify(plan.slides[index]?.diagram?.edges ?? null)))
          throw new Error('Automatic correction attempted to change native diagram relations; explicit revision and source review required');
      } catch (error) {
        state.limitations.push({ stage: 'applying-corrections', reason: `Correction rejected; retained reviewed pass ${pass + 1}: ${error.message}` });
        break;
      }
      inference.push({ stage: 'applying-corrections', ...corrected.receipt });
      if (JSON.stringify(corrected.plan) === JSON.stringify(plan)) {
        state.limitations.push({ stage: 'applying-corrections', reason: 'Model returned an unchanged plan despite major review findings' });
        break;
      }
      plan = corrected.plan;
      const correctedCover = coverSlot && plan.slides.find(slide => slide.id === coverSlot.id);
      if (correctedCover && ['cover', 'photo', 'editorial'].includes(correctedCover.layout)) {
        correctedCover.visualPrompt = suppliedCoverPrompt;
        delete correctedCover.visualKind;
      }
      writeJson(path.join(versionDir, 'plan.json'), plan);
    }
    writeJson(path.join(versionDir, 'inference-receipts.json'), inference);
    if (final.requestedVisualOmitted) state.limitations.push({ stage: 'designing-presentation', reason: 'Brief requested an illustration or photo, but the model plan omitted a visual prompt' });
    state.status = final.accepted ? 'accepted' : 'partial';
    state.accepted = final.accepted;
    state.final = final;
    state.finishedAt = now();
    stage('final-acceptance', { accepted: state.accepted, issues: final.issues.length, limitations: state.limitations.length });
    old.versions[old.versions.length - 1] = { version, createdAt: state.startedAt, status: state.status, directory: versionDir, revision: revision ?? null, retry: resume };
    old.updatedAt = now();
    writeJson(projectFile, old);
    onProgress(state.accepted ? 'presentation-ready' : 'presentation-partial', { accepted: state.accepted, pptxFile: final.pptxFile });
    return { projectFile, stateFile, ...state };
  } catch (error) {
    state.status = signal?.aborted ? 'cancelled' : 'failed'; state.error = error.message; state.finishedAt = now();
    stage(state.status, { reason: error.message });
    old.versions[old.versions.length - 1].status = state.status;
    old.updatedAt = now();
    writeJson(projectFile, old);
    throw error;
  } finally { fs.closeSync(fd); fs.rmSync(lock, { force: true }); }
}
