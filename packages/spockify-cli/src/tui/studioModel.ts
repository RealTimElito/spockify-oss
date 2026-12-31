import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export function studioPlanningModel(apiModel: string, directOllama: boolean): string {
  if (/^(?:auto|spockify-auto)$/i.test(apiModel)) return directOllama ? 'gpt-oss:20b' : 'gpt-oss-20b';
  return apiModel;
}

export function newStudioProjectDir(brief: string, dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), now = Date.now(), id = randomUUID()): string {
  const slug = brief.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'presentation';
  return path.join(dataHome, 'spockify', 'studio', `${now}-${slug}-${id.slice(0, 8)}`);
}
