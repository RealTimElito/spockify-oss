# 20 — tip 68 topo/ledger + GPUHost rate

## Compose
- topo_sort: Round 1 green
- ledger: Round 1 green

## GPUHost careful (LiteLLM PF :24001)
- tip68c rate: **~18s** Round 1, 3 passed
- tip68a timed out when PF dropped; tip68b connection refused — recreate PF before GPUHost micros
