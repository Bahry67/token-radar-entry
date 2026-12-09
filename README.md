# token-radar-entry

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Bahry67/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Bahry67/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot, with all 758 protocols accounted for in a ledger (229 ranked pre-token candidates, 416 recording a trading token, 44 bridge products, 42 CEX listings, 27 wrapped/staked/versioned products). Ranked protocols are priced by expected value: a size curve fitted on token peers (log mcap on log TVL, held-out tested) times launch odds from a logistic model over peer records, with bootstrap rank ranges, a per-row fitted-value decomposition (size contribution around the average peer plus the shrunk category offset) and a costed farm verdict (expected net per hour, with a sensitivity pair for halved/doubled allocation share) for each. The dashboard leads with a top-10 spotlight and model-evidence strip, then a static, sortable, filterable board with a per-protocol detail view showing why it ranks where it does, the full model math, odds factors, verdict economics and a protocol-specific farm plan.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=desqb3zf&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
