#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadSpec } from './spec.mjs';
import { buildPresentation } from './render.mjs';
import { inspectPptx, renderPreview, writeManifest } from './qa.mjs';
import { StudioModelClient, StudioImageClient } from './model.mjs';
import { runStudio } from './workflow.mjs';

async function main() {
  const [command, specArg, outputArg, ...rest] = process.argv.slice(2);
  if (command === 'create' || command === 'revise' || command === 'retry' || command === 'rebuild') {
    if (!specArg || (command === 'create' || command === 'revise') && !outputArg) throw new Error('Usage: studio create "BRIEF" PROJECT_DIR | studio revise PROJECT_DIR "REQUEST" | studio retry PROJECT_DIR | studio rebuild PROJECT_DIR');
    const optionArgs = command === 'retry' || command === 'rebuild' ? [outputArg, ...rest].filter(Boolean) : rest;
    const options = Object.fromEntries(optionArgs.flatMap((arg, index) => arg.startsWith('--') && optionArgs[index + 1] ? [[arg.slice(2), optionArgs[index + 1]]] : []));
    const sourceFiles = optionArgs.flatMap((arg, index) => arg === '--source-file' && optionArgs[index + 1] ? [optionArgs[index + 1]] : []);
    const baseUrl = options['base-url'] ?? process.env.SPOCKIFY_STUDIO_BASE_URL ?? 'http://127.0.0.1:11434';
    const modelId = options.model ?? process.env.SPOCKIFY_STUDIO_MODEL ?? 'qwen3.5:2b';
    const transport = options.transport ?? process.env.SPOCKIFY_STUDIO_TRANSPORT ?? 'ollama';
    const model = new StudioModelClient({ baseUrl, model: modelId, transport, apiKey: process.env.SPOCKIFY_API_KEY,
      think: transport === 'ollama' && /^qwen3\.5:/i.test(modelId) ? false : /^gpt-oss[-:]/i.test(modelId) ? 'low' : undefined });
    const visionId = options['vision-model'] ?? process.env.SPOCKIFY_STUDIO_VISION_MODEL ?? 'qwen3.5:2b';
    const visionModel = new StudioModelClient({
      baseUrl: options['vision-base-url'] ?? process.env.SPOCKIFY_STUDIO_VISION_BASE_URL ?? 'http://127.0.0.1:11434',
      model: visionId,
      transport: options['vision-transport'] ?? process.env.SPOCKIFY_STUDIO_VISION_TRANSPORT ?? 'ollama',
      apiKey: process.env.SPOCKIFY_STUDIO_VISION_API_KEY,
      think: /^qwen3\.5:/i.test(visionId) ? false : undefined,
    });
    const imageId = options['image-model'] ?? process.env.SPOCKIFY_STUDIO_IMAGE_MODEL;
    const imageModel = imageId ? new StudioImageClient({ baseUrl: options['image-base-url'] ?? process.env.SPOCKIFY_STUDIO_IMAGE_BASE_URL ?? baseUrl,
      model: imageId, apiKey: process.env.SPOCKIFY_STUDIO_IMAGE_API_KEY ?? process.env.SPOCKIFY_API_KEY }) : undefined;
    const result = await runStudio({
      brief: command === 'create' ? specArg : JSON.parse(fs.readFileSync(path.join(specArg, 'project.json'), 'utf8')).brief,
      projectDir: command === 'create' ? outputArg : specArg,
      revision: command === 'revise' ? outputArg : undefined,
      resume: command === 'retry',
      rebuild: command === 'rebuild',
      sourceFiles,
      coverImageFile: options['cover-image'],
      model, visionModel, imageModel,
      onProgress: (stage, detail) => process.stderr.write(`[Studio] ${stage}${detail ? ` ${JSON.stringify(detail)}` : ''}\n`),
    });
    process.stdout.write(JSON.stringify({ status: result.status, accepted: result.accepted, pptxFile: result.final?.pptxFile, pdfFile: result.final?.pdfFile,
      projectFile: result.projectFile, stateFile: result.stateFile, issueCount: result.final?.issues?.length ?? 0,
      advisoryVisualIssueCount: result.final?.advisoryVisualIssues?.length ?? 0, visionQualified: result.final?.visionQualified ?? false,
      limitations: result.limitations.map(item => ({ stage: item.stage, reason: item.reason })) }, null, 2) + '\n');
    return;
  }
  if (command !== 'build' || !specArg || !outputArg) {
    throw new Error('Usage: node src/cli.mjs build SPEC.json OUTPUT_DIRECTORY | create "BRIEF" PROJECT_DIRECTORY | revise PROJECT_DIRECTORY "REQUEST"');
  }
  const { spec, specDir } = loadSpec(specArg);
  const outputDir = path.resolve(outputArg);
  fs.mkdirSync(outputDir, { recursive: true });
  const pptxFile = path.join(outputDir, `${spec.id}.pptx`);
  const copySpec = path.join(outputDir, 'specification.json');
  fs.copyFileSync(path.resolve(specArg), copySpec);
  const assets = [...new Set(spec.slides.flatMap(slide => slide.objects.filter(object => object.kind === 'image').map(object => object.asset)))];
  for (const asset of assets) {
    const destination = path.join(outputDir, asset);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(specDir, asset), destination);
  }
  await buildPresentation(spec, specDir, pptxFile);
  const checks = await inspectPptx(pptxFile, spec.slides.length, spec);
  const preview = renderPreview(pptxFile, outputDir, spec.slides.length);
  let commit = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: specDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // Exported specifications and assets remain rebuildable outside a Git checkout.
  }
  const manifest = writeManifest(outputDir, copySpec, pptxFile, preview, checks, commit, assets.map(asset => path.join(outputDir, asset)));
  process.stdout.write(JSON.stringify({ pptxFile, ...checks, pdfFile: preview.pdfFile, contactFile: preview.contactFile, manifest: path.join(outputDir, 'manifest.json'), files: manifest.files.length }, null, 2) + '\n');
}

main().catch(error => { console.error(error.stack ?? error.message); process.exitCode = 1; });
