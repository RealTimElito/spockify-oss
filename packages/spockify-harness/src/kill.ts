import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { closeSync, openSync, readFileSync, readdirSync } from 'node:fs';
import {
  isolatedSpawn,
  isolationRequested,
  sanitizeIsolateEnv,
} from './isolate';
import { admitJob, releaseJob } from './job';

// Linux is the supported host for process-group ownership checks. A PGID can
// be reused even when its leader has exited, so retain identities of members
// that belonged to the group before SIGTERM, not only the leader's identity.
type GroupMember = { pid: number; startTime: string };

function procStat(pid: number): { pgrp: number; startTime: string; state: string } | undefined {
  if (process.platform !== 'linux') return undefined;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const endName = stat.lastIndexOf(') ');
    if (endName < 0) return undefined;
    const fields = stat.slice(endName + 2).trim().split(/\s+/);
    const pgrp = Number(fields[2]);
    const startTime = fields[19];
    if (!Number.isSafeInteger(pgrp) || !startTime || !/^\d+$/.test(startTime)) return undefined;
    return { pgrp, startTime, state: fields[0] || '' };
  } catch {
    return undefined;
  }
}

function groupMembers(pgid: number): GroupMember[] {
  if (process.platform !== 'linux') return [];
  try {
    return readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .map((name) => Number(name))
      .map((pid) => ({ pid, stat: procStat(pid) }))
      .filter(({ stat }) => stat?.pgrp === pgid && stat.state !== 'Z' && stat.state !== 'X')
      .map(({ pid, stat }) => ({ pid, startTime: stat!.startTime }));
  } catch {
    return [];
  }
}

type PendingGroup = { pgid: number; members: GroupMember[]; timer: NodeJS.Timeout };

function ownsPendingGroup(group: PendingGroup): boolean {
  return group.members.some(({ pid, startTime }) => {
    const current = procStat(pid);
    return current?.pgrp === group.pgid && current.startTime === startTime && current.state !== 'Z' && current.state !== 'X';
  });
}

/**
 * Kill registry: track in-flight tool processes and cascade AbortSignal.
 * Phase 1 control plane — process-group SIGTERM then ownership-checked SIGKILL.
 * A child created after the TERM snapshot may outlive its original members;
 * escalation then refuses the unprovable group number (see docs/HARNESS.md).
 */
export class KillRegistry {
  private readonly procs = new Map<string, ChildProcess>();
  private readonly children = new Map<string, Set<string>>();
  private readonly pendingGroups = new Map<string, PendingGroup>();

  private rememberGroup(id: string, pgid: number, members: GroupMember[]): void {
    const previous = this.pendingGroups.get(id);
    if (previous) clearTimeout(previous.timer);
    // The shell leader may close while a background child in its process group
    // still ignores SIGTERM. Keep the group addressable past that close event.
    const timer = setTimeout(() => {
      if (this.pendingGroups.get(id)?.timer === timer) this.pendingGroups.delete(id);
    }, 5_000);
    timer.unref();
    this.pendingGroups.set(id, { pgid, members, timer });
  }

  private forgetGroup(id: string): void {
    const pending = this.pendingGroups.get(id);
    if (pending) clearTimeout(pending.timer);
    this.pendingGroups.delete(id);
  }

  track(id: string, child: ChildProcess, parentId?: string): void {
    if (this.procs.has(id) || this.pendingGroups.has(id)) {
      // A duplicate ID must never replace a different process or inherit its
      // pending escalation. Stop the new detached group before rejecting it.
      try {
        if (child.pid && procStat(child.pid)?.pgrp === child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        child.kill('SIGKILL');
      }
      throw new Error(`kill registry id already active: ${id}`);
    }
    this.procs.set(id, child);
    const untrackClosedChild = () => {
      if (this.procs.get(id) === child) this.untrack(id);
    };
    child.once('close', untrackClosedChild);
    child.once('error', untrackClosedChild);
    if (parentId) {
      const set = this.children.get(parentId) || new Set<string>();
      set.add(id);
      this.children.set(parentId, set);
    }
  }

  untrack(id: string): void {
    this.procs.delete(id);
    this.children.delete(id);
    for (const set of this.children.values()) set.delete(id);
  }

  /** Kill tool + cascaded children. Returns killed ids. */
  kill(id: string, signal: NodeJS.Signals = 'SIGTERM'): string[] {
    const killed: string[] = [];
    const cascade = (tid: string) => {
      const kids = this.children.get(tid);
      if (kids) {
        for (const k of [...kids]) cascade(k);
      }
      const proc = this.procs.get(tid);
      const pending = this.pendingGroups.get(tid);
      const pgid = pending?.pgid ?? proc?.pid;
      if (proc || pgid) {
        if (pending && !ownsPendingGroup(pending)) {
          this.forgetGroup(tid);
          return;
        }
        const members = signal === 'SIGTERM' && pgid ? groupMembers(pgid) : [];
        let groupSignaled = false;
        try {
          if (pgid) {
            try {
              process.kill(-pgid, signal);
              groupSignaled = true;
            } catch {
              proc?.kill(signal);
            }
          } else {
            proc?.kill(signal);
          }
        } catch {
          /* already dead */
        }
        if (signal === 'SIGTERM' && pgid && groupSignaled && members.length > 0) {
          this.rememberGroup(tid, pgid, members);
        }
        if (signal === 'SIGKILL') this.forgetGroup(tid);
        killed.push(tid);
      }
    };
    cascade(id);
    return killed;
  }

  killAll(signal: NodeJS.Signals = 'SIGTERM'): string[] {
    const ids = [...new Set([...this.procs.keys(), ...this.pendingGroups.keys()])];
    const out = new Set<string>();
    for (const id of ids) {
      if (out.has(id)) continue;
      for (const killed of this.kill(id, signal)) out.add(killed);
    }
    return [...out];
  }
}

/** Spawn bash with detached process group for kill-cascade. */
export function spawnBashGroup(
  command: string,
  cwd: string,
  env?: NodeJS.ProcessEnv,
): ChildProcess {
  const rawEnv: NodeJS.ProcessEnv = { ...(env || process.env) };
  const useEnv = isolationRequested(rawEnv)
    ? sanitizeIsolateEnv(rawEnv)
    : rawEnv;
  const job = admitJob(cwd, useEnv);
  useEnv.SPOCKIFY_JOB_ID = job.job_id;
  let wrap;
  try {
    wrap = isolatedSpawn(command, cwd, useEnv);
  } catch (err) {
    releaseJob(job.job_id, cwd, useEnv);
    throw err;
  }
  const stdio: StdioOptions = ['ignore', 'pipe', 'pipe'];
  let seccompFd: number | undefined;
  try {
    if (wrap.seccompPath) {
      seccompFd = openSync(wrap.seccompPath, 'r');
      stdio.push(seccompFd);
    }
    const child = spawn(wrap.file, wrap.args, {
      cwd,
      env: useEnv,
      stdio,
      detached: true,
    });
    if (seccompFd !== undefined) {
      try {
        closeSync(seccompFd);
      } catch {
        /* child holds the dup */
      }
    }
    const done = () => {
      try {
        releaseJob(job.job_id, cwd, useEnv);
      } catch {
        /* persist best-effort */
      }
    };
    child.on('close', done);
    child.on('error', done);
    return child;
  } catch (err) {
    if (seccompFd !== undefined) {
      try {
        closeSync(seccompFd);
      } catch {
        /* already closed */
      }
    }
    releaseJob(job.job_id, cwd, useEnv);
    throw err;
  }
}
