import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import ts from 'typescript';

function fixture(mode: string) {
  const timers = new Map<number, () => void>();
  let serial = 0, executions = 0, bridgeCommands = 0;
  let end: ((event: any) => void) | undefined;
  const disposable = { dispose() {} };
  const execution = { async *read() { yield 'shell output'; } };
  const integration = { executeCommand() {
    executions++;
    queueMicrotask(() => end?.({ terminal, execution, exitCode: 0 }));
    return execution;
  } };
  const terminal = {
    name: 'Spockify Agent', exitStatus: undefined,
    get shellIntegration() {
      if (mode === 'shell-getter') throw new Error('proposal unavailable');
      return mode.startsWith('end-') || mode === 'supported' ? integration : undefined;
    },
    sendText() { bridgeCommands++; },
  };
  const window = {
    terminals: [terminal],
    get onDidChangeTerminalShellIntegration() {
      if (mode === 'change-getter') throw new Error('proposal unavailable');
      if (mode === 'missing') return undefined;
      return (callback: (event: any) => void) => {
        if (mode === 'change-subscribe') throw new Error('proposal unavailable');
        if (mode === 'change-sync') callback({ terminal, shellIntegration: integration });
        else queueMicrotask(() => [...timers.values()].forEach(fn => fn()));
        return disposable;
      };
    },
    get onDidEndTerminalShellExecution() {
      if (mode === 'end-getter') throw new Error('proposal unavailable');
      if (mode === 'end-missing') return undefined;
      return (callback: typeof end) => {
        if (mode === 'end-subscribe') throw new Error('proposal unavailable');
        end = callback; return disposable;
      };
    },
  };
  const source = path.resolve(__dirname, '../src/terminal/remoteExec.ts');
  const compiled = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const nativeRequire = createRequire(source);
  const exports: any = {};
  vm.runInNewContext(compiled, { exports, Buffer, require: (id: string) => id === 'vscode'
    ? { window, Uri: { joinPath: (uri: any, ...parts: string[]) => ({ fsPath: path.join(uri.fsPath, ...parts) }) },
      workspace: { workspaceFolders: [{ uri: { fsPath: '/synthetic-remote' } }], fs: {
        async createDirectory() {}, async writeFile() {}, async stat() {}, async delete() {},
        async readFile(uri: any) { return Buffer.from(uri.fsPath.endsWith('.exit') ? '0' : uri.fsPath.endsWith('.stdout') ? 'bridge output' : ''); },
      } } }
    : nativeRequire(id),
    setTimeout: (callback: () => void) => { timers.set(++serial, callback); return serial; },
    clearTimeout: (timer: number) => timers.delete(timer),
  }, { filename: source });
  return { exports, timers, counts: () => ({ executions, bridgeCommands }) };
}

describe('remote terminal API compatibility', () => {
  for (const mode of ['missing', 'shell-getter', 'change-getter', 'change-subscribe', 'timeout',
    'end-missing', 'end-getter', 'end-subscribe']) {
    it(`uses the remote filesystem bridge without orphan timers: ${mode}`, async () => {
      const f = fixture(mode);
      const result = await f.exports.execOnWorkspaceHost('printf fixture', { timeoutMs: 100 });
      assert.equal(result.exitCode, 0);
      assert.equal(result.stdout, 'bridge output');
      assert.match(result.sandboxNote, /remote fs-bridge/);
      assert.deepEqual(f.counts(), { executions: 0, bridgeCommands: 1 });
      assert.equal(f.timers.size, 0);
    });
  }
  for (const mode of ['supported', 'change-sync']) {
    it(`retains supported shell execution: ${mode}`, async () => {
      const f = fixture(mode);
      const result = await f.exports.execOnWorkspaceHost('printf fixture', { timeoutMs: 100 });
      assert.equal(result.exitCode, 0);
      assert.equal(result.stdout, 'shell output');
      assert.deepEqual(f.counts(), { executions: 1, bridgeCommands: 0 });
    });
  }
});
