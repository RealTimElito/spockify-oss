/** Exit status for a completed one-shot coding request; not proof of code correctness. */
export function oneShotExitCode(reason: string): number {
  return reason === 'cancelled' ? 130 : reason === 'failed' ? 1 : ['exhausted', 'blocked'].includes(reason) ? 2 : ['verified', 'unverified'].includes(reason) ? 0 : 1;
}
