import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { KillRegistry, spawnBashGroup } from '../src/kill';
import {
  runAgentTurn,
  ToolRegistry,
  registerHarnessTools,
  ReplayGuard,
} from '../src/index';
import {
  killTaskAgent,
  runTaskBash,
  spawnTaskAgent,
} from '../src/taskAgent';
import type { HarnessEvent } from '../src/types';

function shellSleepTransport(id = 'sleep1'): ModelTransport {
  let calls = 0;
  return {
    async *streamChatCompletions() {
      calls++;
      if (calls === 1) {
        yield {
          toolCalls: [
            {
              id,
              name: 'shell',
              arguments: { command: 'sleep 30' },
            },
          ],
        };
      } else {
        yield { content: 'parent continued after kill' };
      }
    },
  } as unknown as ModelTransport;
}

describe('kill', () => {
  it('kills sleep via process group and returns id', async () => {
    const reg = new KillRegistry();
    const child = spawnBashGroup('sleep 30', process.cwd());
    reg.track('sleep1', child);
    await new Promise((r) => setTimeout(r, 50));
    const killed = reg.kill('sleep1', 'SIGTERM');
    assert.ok(killed.includes('sleep1'));
    await new Promise<void>((resolve) => {
      child.on('close', () => resolve());
      setTimeout(resolve, 2000);
    });
  });

  it('cascades parent → child tool ids', () => {
    const reg = new KillRegistry();
    const parent = spawnBashGroup('sleep 30', process.cwd());
    const child = spawnBashGroup('sleep 30', process.cwd());
    reg.track('p', parent);
    reg.track('c', child, 'p');
    const killed = reg.kill('p', 'SIGKILL');
    assert.ok(killed.includes('c'));
    assert.ok(killed.includes('p'));
  });

  it('can force-kill a shell that ignores the first termination signal', async () => {
    const reg = new KillRegistry();
    const child = spawnBashGroup('trap "" TERM; printf READY; while :; do sleep 0.2; done', process.cwd());
    reg.track('term-resistant', child);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('shell did not start')), 2000);
        child.stdout?.once('data', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      assert.deepEqual(reg.kill('term-resistant', 'SIGTERM'), ['term-resistant']);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(child.exitCode, null, 'shell should remain alive after SIGTERM');
      assert.deepEqual(reg.kill('term-resistant', 'SIGKILL'), ['term-resistant']);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('force kill did not close the shell')), 2000);
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } finally {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already stopped */ }
      }
      reg.untrack('term-resistant');
    }
  });

  it('can force-kill a background child after its shell leader closes', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'spockify-kill-'));
    const marker = path.join(dir, 'child-writes');
    const command = `bash -c 'trap "" TERM; exec >/dev/null 2>&1; while :; do printf x >> "${marker}"; sleep 0.05; done' & printf READY; wait`;
    const reg = new KillRegistry();
    const child = spawnBashGroup(command, process.cwd());
    reg.track('closed-leader', child);
    const close = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('shell leader did not close')), 2000);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('background child did not start')), 2000);
        child.stdout?.once('data', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      const markerDeadline = Date.now() + 2000;
      while (!existsSync(marker) && Date.now() < markerDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(existsSync(marker), 'background child should write before termination');
      assert.deepEqual(reg.kill('closed-leader', 'SIGTERM'), ['closed-leader']);
      await close;
      const before = statSync(marker).size;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.ok(statSync(marker).size > before, 'background child should survive leader close');
      assert.deepEqual(reg.kill('closed-leader', 'SIGKILL'), ['closed-leader']);
      await new Promise((resolve) => setTimeout(resolve, 120));
      const after = statSync(marker).size;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.equal(statSync(marker).size, after, 'background child should stop after force kill');
      assert.deepEqual(reg.kill('closed-leader', 'SIGKILL'), [], 'completed escalation should clear the group');
    } finally {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already stopped */ }
      }
      reg.untrack('closed-leader');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a reused tool id without replacing or killing its prior group', async () => {
    const reg = new KillRegistry();
    const first = spawnBashGroup('trap "" TERM; printf READY; while :; do sleep 0.2; done', process.cwd());
    reg.track('same-id', first);
    let second: ReturnType<typeof spawnBashGroup> | undefined;
    try {
      await new Promise<void>((resolve) => first.stdout?.once('data', () => resolve()));
      assert.deepEqual(reg.kill('same-id', 'SIGTERM'), ['same-id']);
      second = spawnBashGroup('sleep 30', process.cwd());
      const secondClosed = new Promise<void>((resolve) => second?.once('close', () => resolve()));
      assert.throws(() => reg.track('same-id', second!), /id already active/);
      await secondClosed;
      assert.equal(first.exitCode, null, 'the original shell must remain tracked');
      assert.deepEqual(reg.kill('same-id', 'SIGKILL'), ['same-id']);
    } finally {
      for (const proc of [first, second]) {
        if (!proc?.pid) continue;
        try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* already stopped */ }
      }
      reg.untrack('same-id');
    }
  });

  it('refuses escalation when a recycled group has no living leader', async () => {
    const reg = new KillRegistry();
    const old = spawnBashGroup('sleep 30', process.cwd());
    reg.track('stale-id', old);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'spockify-recycled-group-'));
    const marker = path.join(dir, 'child-writes');
    const command = `bash -c 'trap "" TERM; exec >/dev/null 2>&1; while :; do printf x >> "${marker}"; sleep 0.05; done' & printf READY; wait`;
    let fresh: ReturnType<typeof spawnBashGroup> | undefined;
    try {
      assert.deepEqual(reg.kill('stale-id', 'SIGTERM'), ['stale-id']);
      await new Promise<void>((resolve) => old.once('close', () => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 120));
      fresh = spawnBashGroup(command, process.cwd());
      const freshClosed = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('fresh leader did not close')), 2000);
        fresh?.once('close', () => { clearTimeout(timer); resolve(); });
      });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('fresh background child did not start')), 2000);
        fresh?.stdout?.once('data', () => { clearTimeout(timer); resolve(); });
      });
      const markerDeadline = Date.now() + 2000;
      while (!existsSync(marker) && Date.now() < markerDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(existsSync(marker), 'fresh group child should be alive');
      process.kill(-fresh.pid!, 'SIGTERM');
      await freshClosed;
      const before = statSync(marker).size;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.ok(statSync(marker).size > before, 'fresh background child should survive leader exit');
      const pending = (reg as unknown as {
        pendingGroups: Map<string, { pgid: number }>;
      }).pendingGroups.get('stale-id');
      assert.ok(pending, 'prior termination should retain a bounded group identity');
      pending.pgid = fresh.pid!; // Simulate reuse without waiting for a real PID wraparound.
      assert.deepEqual(reg.kill('stale-id', 'SIGKILL'), []);
      const after = statSync(marker).size;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.ok(statSync(marker).size > after, 'fresh child must not receive the old kill');
    } finally {
      for (const proc of [old, fresh]) {
        if (!proc?.pid) continue;
        try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* already stopped */ }
      }
      reg.untrack('stale-id');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an unprovable child created by a TERM trap after the ownership snapshot', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'spockify-late-child-'));
    const marker = path.join(dir, 'child-writes');
    const childScript = path.join(dir, 'child.sh');
    const leaderScript = path.join(dir, 'leader.sh');
    writeFileSync(childScript, `trap '' TERM\nexec >/dev/null 2>&1\nwhile :; do printf x >> '${marker}'; sleep 0.05; done\n`);
    writeFileSync(leaderScript, `trap "bash '${childScript}' & exit 0" TERM\nprintf READY\nwhile :; do sleep 0.05; done\n`);
    const reg = new KillRegistry();
    const leader = spawnBashGroup(`bash '${leaderScript}'`, process.cwd());
    reg.track('late-child', leader);
    const closed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TERM-trapped leader did not close')), 2000);
      leader.once('close', () => { clearTimeout(timer); resolve(); });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('TERM-trapped shell did not start')), 2000);
        leader.stdout?.once('data', () => { clearTimeout(timer); resolve(); });
      });
      assert.deepEqual(reg.kill('late-child', 'SIGTERM'), ['late-child']);
      await closed;
      const deadline = Date.now() + 2000;
      while (!existsSync(marker) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(existsSync(marker), 'TERM trap should have started a late child');
      assert.deepEqual(reg.kill('late-child', 'SIGKILL'), [], 'new child has no pre-TERM identity proof');
      const before = statSync(marker).size;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.ok(statSync(marker).size > before, 'fail-closed escalation must leave this late child untouched');
    } finally {
      if (leader.pid) {
        try { process.kill(-leader.pid, 'SIGKILL'); } catch { /* already stopped */ }
      }
      reg.untrack('late-child');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sleep 30 + abort → toolKilled; parent continues', async () => {
    const tools = new ToolRegistry();
    registerHarnessTools(tools);
    const events: HarnessEvent[] = [];
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);

    await runAgentTurn({
      transport: shellSleepTransport('sleep_abort'),
      registry: tools,
      model: 'mock',
      mode: 'agent',
      messages: [{ role: 'user', content: 'sleep' }],
      cwd: process.cwd(),
      yolo: true,
      maxTurns: 4,
      signal: ac.signal,
      onEvent: (e) => events.push(e),
    });

    assert.ok(
      events.some((e) => e.type === 'toolKilled'),
      `expected toolKilled, got ${events.map((e) => e.type).join(',')}`,
    );

    // Parent continues: a fresh turn after abort still runs.
    const cont: HarnessEvent[] = [];
    let n = 0;
    const echo: ModelTransport = {
      async *streamChatCompletions() {
        n++;
        yield { content: n === 1 ? 'ok-continued' : 'done' };
      },
    } as unknown as ModelTransport;
    await runAgentTurn({
      transport: echo,
      registry: tools,
      model: 'mock',
      mode: 'ask',
      messages: [{ role: 'user', content: 'ping' }],
      cwd: process.cwd(),
      yolo: true,
      maxTurns: 2,
      onEvent: (e) => cont.push(e),
    });
    assert.ok(cont.some((e) => e.type === 'text' && e.content.includes('ok-continued')));
    assert.ok(cont.some((e) => e.type === 'done'));
  });

  it('killing a task kills the inner shell', async () => {
    const handle = spawnTaskAgent('bash');
    const pending = runTaskBash(handle, 'sleep 30', process.cwd(), 60_000);
    await new Promise((r) => setTimeout(r, 80));
    const killed = killTaskAgent(handle);
    assert.ok(killed.length >= 1, 'expected at least one killed tool id');
    const result = await Promise.race([
      pending,
      new Promise<{ ok: boolean; content: string }>((resolve) =>
        setTimeout(() => resolve({ ok: false, content: 'timeout-wait' }), 4000),
      ),
    ]);
    assert.notEqual(result.content, 'timeout-wait');
    assert.equal(result.ok, false);
  });

  it('reused tool_call_id does not false-kill', async () => {
    const g = new ReplayGuard();
    assert.equal(g.check('call_dup'), null);
    assert.match(g.check('call_dup') || '', /replay_protection/);

    const tools = new ToolRegistry();
    registerHarnessTools(tools);
    const events: HarnessEvent[] = [];
    let calls = 0;
    const transport: ModelTransport = {
      async *streamChatCompletions() {
        calls++;
        if (calls === 1) {
          yield {
            toolCalls: [
              {
                id: 'dup',
                name: 'shell',
                arguments: { command: 'echo one' },
              },
              {
                id: 'dup',
                name: 'shell',
                arguments: { command: 'echo two' },
              },
            ],
          };
        } else {
          yield { content: 'finished' };
        }
      },
    } as unknown as ModelTransport;

    await runAgentTurn({
      transport,
      registry: tools,
      model: 'mock',
      mode: 'agent',
      messages: [{ role: 'user', content: 'dup' }],
      cwd: process.cwd(),
      yolo: true,
      maxTurns: 4,
      onEvent: (e) => events.push(e),
    });

    assert.ok(!events.some((e) => e.type === 'toolKilled'));
    const replay = events.find(
      (e) =>
        e.type === 'toolResult' &&
        typeof e.error === 'string' &&
        /replay_protection/.test(e.error),
    );
    assert.ok(replay, 'expected replay_protection toolResult, not toolKilled');
  });
});
