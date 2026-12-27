import type { Writable } from 'node:stream';

/** Flush piped output before explicit exit, without waiting forever on a reader. */
export async function exitAfterOutput(code: number, timeoutMs = 10000): Promise<never> {
  process.stdin.pause();
  process.stdin.unref?.();
  const flush = (stream: Writable): Promise<boolean> => new Promise(resolve => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const failed = () => finish(false);
    const timer = setTimeout(failed, timeoutMs);
    // A write callback can run before its matching error event (e.g. EPIPE).
    // Keep this handler until the explicit exit, preserving the intended code.
    stream.on('error', failed);
    // The callback follows all earlier console/write output on this stream.
    try { stream.write('', error => finish(!error)); }
    catch { failed(); }
  });
  const drained = await Promise.all([flush(process.stdout), flush(process.stderr)]);
  process.exit(drained.every(Boolean) || code !== 0 ? code : 1);
}
