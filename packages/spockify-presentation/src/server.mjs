import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { StudioModelClient, StudioImageClient } from './model.mjs';
import { runStudio } from './workflow.mjs';

const json = (response, status, value) => {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
};
const idPattern = /^[0-9a-f]{8}-[0-9a-f-]{27,36}$/i;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const decodeSources = payload => {
  if (payload.sources === undefined) return [];
  if (!Array.isArray(payload.sources) || payload.sources.length > 5) throw new Error('Studio accepts at most five attached source files');
  let total = 0;
  return payload.sources.map(source => {
    if (!source || typeof source.name !== 'string' || source.name.length > 200 ||
      !/\.(?:txt|md|csv|pdf)$/i.test(source.name) || typeof source.dataBase64 !== 'string' ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(source.dataBase64))
      throw new Error('Studio attachment must be a named TXT, MD, CSV or PDF with valid base64 data');
    const bytes = Buffer.from(source.dataBase64, 'base64');
    total += bytes.length;
    if (!bytes.length || bytes.length > 5_000_000 || total > 6_000_000)
      throw new Error('Studio attached source size exceeds the 5 MB per file or 6 MB request limit');
    return { name: source.name, bytes };
  });
};
const decodeCoverImage = payload => {
  if (payload.coverImage === undefined || payload.coverImage === null) return undefined;
  const image = payload.coverImage;
  if (!image || typeof image.name !== 'string' || image.name.length > 200 ||
    !/\.(?:png|jpe?g)$/i.test(image.name) || typeof image.dataBase64 !== 'string' ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.dataBase64))
    throw new Error('Studio cover image must be a named PNG or JPEG with valid base64 data');
  const bytes = Buffer.from(image.dataBase64, 'base64');
  if (!bytes.length || bytes.length > 5_000_000) throw new Error('Studio cover image exceeds the 5 MB limit');
  return { name: image.name, bytes };
};

export function createStudioServer({ dataDir, token, model, visionModel, imageModel, visionQualified = false } = {}) {
  if (!dataDir || !token || !model || !visionModel) throw new Error('Studio service needs dataDir, token, model and visionModel');
  const root = path.resolve(dataDir);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let activeId = null;
  let activeTargetVersion = null;
  let activeController = null;
  const startupErrors = new Map();
  const authenticate = request => {
    const supplied = Buffer.from(String(request.headers['x-studio-token'] ?? ''));
    const expected = Buffer.from(token);
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  };
  const owner = request => String(request.headers['x-studio-user-id'] ?? '').trim();
  const projectPath = id => path.join(root, id);
  const authorizedProject = (request, id) => {
    if (!idPattern.test(id)) return null;
    const dir = projectPath(id);
    const ownerFile = path.join(dir, 'owner.json');
    if (!fs.existsSync(ownerFile) || readJson(ownerFile).userId !== owner(request)) return null;
    return dir;
  };
  const receive = request => new Promise((resolve, reject) => {
    let raw = '';
    request.on('data', chunk => {
      raw += chunk;
      if (raw.length > 8_100_000) { reject(new Error('Studio request exceeds 8.1 MB')); request.destroy(); }
    });
    request.on('end', () => { try { resolve(JSON.parse(raw)); } catch { reject(new Error('Studio request needs JSON')); } });
    request.on('error', reject);
  });
  return http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    const pathname = requestUrl.pathname;
    if (pathname === '/health' && request.method === 'GET') return json(response, 200, { status: 'ok', active: Boolean(activeId) });
    if (!authenticate(request) || !owner(request)) return json(response, 401, { error: 'Studio service authentication required' });
    const match = pathname.match(/^\/jobs\/([^/]+)(?:\/files\/(pptx|pdf))?$/);
    if (request.method === 'POST' && pathname === '/jobs') {
      if (activeId) return json(response, 429, { error: 'Studio worker busy; retry later' });
      let payload;
      try { payload = await receive(request); } catch (error) { return json(response, 400, { error: error.message }); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json(response, 400, { error: 'Studio request needs a JSON object' });
      if (typeof payload.brief !== 'string' || payload.brief.trim().length < 20 || payload.brief.length > 20000) return json(response, 400, { error: 'Brief must contain 20–20000 characters' });
      let sourceFiles;
      try { sourceFiles = decodeSources(payload); } catch (error) { return json(response, 400, { error: error.message }); }
      let coverImageFile;
      try { coverImageFile = decodeCoverImage(payload); } catch (error) { return json(response, 400, { error: error.message }); }
      const id = crypto.randomUUID();
      const dir = projectPath(id);
      fs.mkdirSync(dir, { recursive: false, mode: 0o700 });
      fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ userId: owner(request), createdAt: new Date().toISOString() }), { mode: 0o600 });
      activeId = id;
      activeTargetVersion = 1;
      activeController = new AbortController();
      json(response, 202, { id, status: 'queued', version: 1 });
      runStudio({ brief: payload.brief, projectDir: dir, sourceFiles, coverImageFile, model, visionModel, imageModel, visionQualified, signal: activeController.signal })
        .catch(error => { startupErrors.set(id, { version: 1, reason: error.message }); })
        .finally(() => { activeId = null; activeTargetVersion = null; activeController = null; });
      return;
    }
    const revisionMatch = pathname.match(/^\/jobs\/([^/]+)\/revise$/);
    if (request.method === 'POST' && revisionMatch) {
      const dir = authorizedProject(request, revisionMatch[1]);
      if (!dir) return json(response, 404, { error: 'Not found' });
      if (activeId) return json(response, 429, { error: 'Studio worker busy; retry later' });
      let payload;
      try { payload = await receive(request); } catch (error) { return json(response, 400, { error: error.message }); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json(response, 400, { error: 'Studio request needs a JSON object' });
      if (typeof payload.request !== 'string' || payload.request.trim().length < 3 || payload.request.length > 20000) return json(response, 400, { error: 'Revision request must contain 3–20000 characters' });
      let sourceFiles;
      try { sourceFiles = decodeSources(payload); } catch (error) { return json(response, 400, { error: error.message }); }
      let coverImageFile;
      try { coverImageFile = decodeCoverImage(payload); } catch (error) { return json(response, 400, { error: error.message }); }
      const projectFile = path.join(dir, 'project.json');
      if (!fs.existsSync(projectFile)) return json(response, 409, { error: 'Studio project has not started' });
      const project = readJson(projectFile);
      activeId = revisionMatch[1];
      activeTargetVersion = project.versions.length + 1;
      activeController = new AbortController();
      startupErrors.delete(revisionMatch[1]);
      json(response, 202, { id: revisionMatch[1], status: 'queued', version: activeTargetVersion });
      runStudio({ brief: project.brief, projectDir: dir, revision: payload.request, sourceFiles, coverImageFile, model, visionModel, imageModel, visionQualified, signal: activeController.signal })
        .catch(error => { startupErrors.set(revisionMatch[1], { version: activeTargetVersion, reason: error.message }); })
        .finally(() => { activeId = null; activeTargetVersion = null; activeController = null; });
      return;
    }
    const retryMatch = pathname.match(/^\/jobs\/([^/]+)\/retry$/);
    if (request.method === 'POST' && retryMatch) {
      const dir = authorizedProject(request, retryMatch[1]);
      if (!dir) return json(response, 404, { error: 'Not found' });
      if (activeId) return json(response, 429, { error: 'Studio worker busy; retry later' });
      const projectFile = path.join(dir, 'project.json');
      if (!fs.existsSync(projectFile)) return json(response, 409, { error: 'Studio project has not started' });
      const project = readJson(projectFile);
      if (!['failed', 'cancelled'].includes(project.versions.at(-1)?.status)) return json(response, 409, { error: 'Latest Studio version is not failed or cancelled' });
      activeId = retryMatch[1];
      activeTargetVersion = project.versions.length + 1;
      activeController = new AbortController();
      const targetVersion = activeTargetVersion;
      startupErrors.delete(retryMatch[1]);
      json(response, 202, { id: retryMatch[1], status: 'queued', version: targetVersion, retry: true });
      runStudio({ brief: project.brief, projectDir: dir, resume: true, model, visionModel, imageModel, visionQualified, signal: activeController.signal })
        .catch(error => { startupErrors.set(retryMatch[1], { version: targetVersion, reason: error.message }); })
        .finally(() => { activeId = null; activeTargetVersion = null; activeController = null; });
      return;
    }
    const cancelMatch = pathname.match(/^\/jobs\/([^/]+)\/cancel$/);
    if (request.method === 'POST' && cancelMatch) {
      if (!authorizedProject(request, cancelMatch[1])) return json(response, 404, { error: 'Not found' });
      if (activeId !== cancelMatch[1] || !activeController) return json(response, 409, { error: 'Studio job is not running' });
      activeController.abort();
      return json(response, 202, { id: cancelMatch[1], status: 'cancelling', version: activeTargetVersion });
    }
    if (!match) return json(response, 404, { error: 'Not found' });
    const [, id, fileType] = match;
    const dir = authorizedProject(request, id);
    if (!dir) return json(response, 404, { error: 'Not found' });
    const project = fs.existsSync(path.join(dir, 'project.json')) ? readJson(path.join(dir, 'project.json')) : null;
    const latest = project?.versions?.at(-1);
    const versionDir = version => path.join(dir, 'versions', String(version).padStart(4, '0'));
    const stateForVersion = version => {
      const file = path.join(versionDir(version), 'state.json');
      return fs.existsSync(file) ? readJson(file) : null;
    };
    const state = latest ? stateForVersion(latest.version) ?? { status: 'queued', stage: 'queued', events: [] }
      : { status: 'queued', stage: 'queued', events: [] };
    const pending = activeId === id && (!latest || latest.version < activeTargetVersion);
    const startupError = startupErrors.get(id);
    const failedBeforeStart = !pending && ((!project && activeId !== id) || (startupError && (!latest || latest.version < startupError.version)));
    const versions = (project?.versions ?? []).map(item => {
      const saved = stateForVersion(item.version);
      return { version: item.version, status: saved?.status ?? item.status, accepted: saved?.accepted ?? false,
        files: saved?.final ? { pptx: `/jobs/${id}/files/pptx?version=${item.version}`, pdf: `/jobs/${id}/files/pdf?version=${item.version}` } : null };
    });
    const availableVersion = [...versions].reverse().find(item => item.files)?.version ?? null;
    if (request.method === 'GET' && !fileType) return json(response, 200, {
      id, status: pending ? 'queued' : failedBeforeStart ? 'failed' : state.status === 'running' && activeId !== id ? 'interrupted' : state.status,
      stage: pending ? 'queued' : failedBeforeStart ? 'startup' : state.stage,
      version: pending ? activeTargetVersion : failedBeforeStart ? startupError?.version ?? null : state.version ?? null,
      accepted: pending || failedBeforeStart ? false : state.accepted ?? false,
      events: pending || failedBeforeStart ? [] : state.events?.slice(-30) ?? [], limitations: failedBeforeStart
        ? [{ stage: 'startup', reason: (startupError?.reason ?? 'Worker stopped before project initialization').slice(0, 300) }]
        : state.status === 'running' && activeId !== id
        ? [...(state.limitations ?? []), { stage: state.stage, reason: 'Worker process stopped; inspect project state and lock before manual retry' }]
        : state.limitations ?? [],
      files: !pending && !failedBeforeStart && state.final ? { pptx: `/jobs/${id}/files/pptx?version=${state.version}`, pdf: `/jobs/${id}/files/pdf?version=${state.version}` } : null,
      availableVersion, versions,
    });
    const versionText = requestUrl.searchParams.get('version');
    const requestedVersion = versionText === null ? latest?.version : Number(versionText);
    if (versionText !== null && (!Number.isSafeInteger(requestedVersion) || requestedVersion < 1 || !project?.versions?.some(item => item.version === requestedVersion)))
      return json(response, 400, { error: 'Unknown Studio version' });
    if (request.method === 'GET' && fileType && (pending || failedBeforeStart) && versionText === null)
      return json(response, 409, { error: 'Requested Studio version is not ready' });
    const selectedState = requestedVersion ? stateForVersion(requestedVersion) : null;
    if (request.method === 'GET' && fileType && selectedState?.final) {
      const file = fileType === 'pptx' ? selectedState.final.pptxFile : selectedState.final.pdfFile;
      let absolute;
      try { absolute = fs.realpathSync(file); } catch { return json(response, 404, { error: 'File unavailable' }); }
      if (!absolute.startsWith(`${versionDir(requestedVersion)}${path.sep}`) || !fs.statSync(absolute).isFile()) return json(response, 404, { error: 'File unavailable' });
      response.writeHead(200, { 'content-type': fileType === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/pdf',
        'content-disposition': `attachment; filename="${path.basename(absolute)}"`, 'content-length': fs.statSync(absolute).size, 'cache-control': 'private, no-store' });
      fs.createReadStream(absolute).pipe(response);
      return;
    }
    json(response, 404, { error: 'File unavailable' });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const modelBase = process.env.SPOCKIFY_STUDIO_BASE_URL ?? 'http://127.0.0.1:11434';
  const modelId = process.env.SPOCKIFY_STUDIO_MODEL ?? 'qwen3.5:2b';
  const transport = process.env.SPOCKIFY_STUDIO_TRANSPORT ?? 'ollama';
  const model = new StudioModelClient({ baseUrl: modelBase, model: modelId, transport, apiKey: process.env.SPOCKIFY_STUDIO_MODEL_KEY,
    timeoutMs: Number(process.env.SPOCKIFY_STUDIO_MODEL_TIMEOUT_MS ?? 180000), maxAttempts: Number(process.env.SPOCKIFY_STUDIO_MODEL_MAX_ATTEMPTS ?? 3),
    think: transport === 'ollama' && /^qwen3\.5:/i.test(modelId) ? false : /^gpt-oss[-:]/i.test(modelId) ? 'low' : undefined });
  const visionId = process.env.SPOCKIFY_STUDIO_VISION_MODEL ?? 'qwen3.5:2b';
  const visionModel = new StudioModelClient({ baseUrl: process.env.SPOCKIFY_STUDIO_VISION_BASE_URL ?? 'http://127.0.0.1:11434', model: visionId,
    transport: process.env.SPOCKIFY_STUDIO_VISION_TRANSPORT ?? 'ollama', think: /^qwen3\.5:/i.test(visionId) ? false : undefined });
  const imageModel = process.env.SPOCKIFY_STUDIO_IMAGE_MODEL ? new StudioImageClient({ baseUrl: process.env.SPOCKIFY_STUDIO_IMAGE_BASE_URL ?? modelBase,
    model: process.env.SPOCKIFY_STUDIO_IMAGE_MODEL, apiKey: process.env.SPOCKIFY_STUDIO_IMAGE_KEY }) : undefined;
  const server = createStudioServer({ dataDir: process.env.SPOCKIFY_STUDIO_DATA_DIR, token: process.env.SPOCKIFY_STUDIO_SERVICE_TOKEN, model, visionModel, imageModel });
  server.listen(Number(process.env.SPOCKIFY_STUDIO_PORT ?? 8704), process.env.SPOCKIFY_STUDIO_BIND ?? '127.0.0.1');
}
