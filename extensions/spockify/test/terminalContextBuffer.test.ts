import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import ts from 'typescript';

// Run the actual module against both stable-editor throwing getters and an
// available proposal, without enabling proposed APIs in the test host.
function fixture(mode: 'missing' | 'getter' | 'subscribe' | 'available') {
  const terminal: any = { name: 'fixture' };
  Object.defineProperty(terminal, 'selection', { get() {
    if (mode !== 'available') throw new Error('CANNOT use API proposal: terminalSelection');
    return ' selected text ';
  } });
  let write: ((event: any) => void) | undefined;
  let close: ((terminal: any) => void) | undefined;
  const disposable = { dispose() {} };
  const window = {
    terminals: [terminal], activeTerminal: terminal,
    onDidOpenTerminal() { return disposable; },
    onDidCloseTerminal(callback: typeof close) { close = callback; return disposable; },
    get onDidWriteTerminalData() {
      if (mode === 'getter') throw new Error('CANNOT use API proposal: terminalDataWriteEvent');
      if (mode === 'missing') return undefined;
      return (callback: typeof write) => {
        if (mode === 'subscribe') throw new Error('CANNOT use API proposal: terminalDataWriteEvent');
        write = callback; return disposable;
      };
    },
  };
  const source = path.resolve(__dirname, '../src/terminal/contextBuffer.ts');
  const compiled = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const nativeRequire = createRequire(source);
  const exports: any = {};
  vm.runInNewContext(compiled, { exports, require: (id: string) => id === 'vscode'
    ? { window, workspace: { getConfiguration: () => ({ get: (_: string, value: any) => value }) } }
    : nativeRequire(id) }, { filename: source });
  return { exports, terminal, subscriptions: [] as any[], write: (data: string) => write?.({ terminal, data }), close: () => close?.(terminal) };
}

describe('optional terminal context proposals', () => {
  for (const mode of ['missing', 'getter', 'subscribe'] as const) {
    it(`keeps activation and capture usable when the proposal is unavailable: ${mode}`, () => {
      const f = fixture(mode);
      assert.doesNotThrow(() => f.exports.registerTerminalContextBuffer(f));
      assert.equal(f.subscriptions.length, 2);
      const snapshot = f.exports.captureTerminalContext();
      assert.equal(snapshot.name, 'fixture');
      assert.equal(snapshot.selection, undefined);
      assert.equal(snapshot.isEmpty, true);
      assert.equal(snapshot.recentOutput, '');
    });
  }
  it('retains selection, output capture, and terminal cleanup when supported', () => {
    const f = fixture('available');
    f.exports.registerTerminalContextBuffer(f);
    assert.equal(f.subscriptions.length, 3);
    f.write('\x1b[31moutput\x1b[0m\n');
    const snapshot = f.exports.captureTerminalContext();
    assert.equal(snapshot.selection, 'selected text');
    assert.equal(snapshot.recentOutput, 'output');
    assert.equal(snapshot.isEmpty, false);
    f.close();
    assert.equal(f.exports.captureTerminalContext().recentOutput, '');
  });
});
