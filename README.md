# token-radar-entry

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Bahry67/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Bahry67/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot. It answers one question: **which pre-token protocol is worth farming next, and what would farming it actually pay?**

Every one of the 758 snapshot protocols is accounted for in a ledger — 229 ranked pre-token candidates, 416 recording a trading token, 44 bridge products, 42 CEX listings, 27 wrapped/staked/versioned products. Bridges and CEX listings are never ranked: they are conduits and venues, not launch candidates.

## How the ranking works

Each ranked protocol gets three numbers:

1. **Fitted value** — what its token could be worth if it launched today. A size curve (log market cap on log TVL) is fit on 128 token peers from the snapshot itself, with per-category offsets, and converted from a log-median to a lognormal mean. The fit is held-out tested: R² 0.229 in-sample, held-out R² 0.151 with a median absolute error of 83% (n=25). That is an order-of-magnitude estimate, and the dashboard says so.
2. **Launch odds** — how strongly the protocol resembles peers that did launch, from a logistic model over peer records (tokenless age, 7-day momentum, category propensity, chain breadth, size). Odds are a propensity, not a promise.
3. **Expected value** = fitted value × launch odds. The board ranks by expected value; that number is the board's implied value. Bootstrap rank ranges (200 resamples of the size curve's residuals) show where the model cannot separate neighbours — a wide band is reported as a band, not hidden behind a point rank.

## Farm verdicts

Each protocol also gets a costed verdict for a mid-size farmer: a per-category allocation share, a 40% chance the activity lands inside the eventual allocation, a 12-week campaign, and per-category setup/gas costs and weekly hours.

- **FARM** — expected net $25/hour or more (73 protocols)
- **MARGINAL** — expected net $5/hour or more (125)
- **SKIP** — under $5/hour (31)

The detail view for every protocol shows the full model math, the odds factors, every verdict input, and a concrete farm plan — change the assumptions and some verdicts flip, and the page shows you exactly which inputs would flip them.

## The dashboard

A static, sortable, filterable board (search, category, chain, verdict, watchlist-only) with a per-protocol detail view, a snapshot ledger, the peer-evidence table behind the odds model, and a plain-language methodology and limitations section. No network calls; everything renders from the data file the program writes beside it.

## Outputs

Running the program writes `board.json` (229 ranked rows), `data.js` (dashboard data), copies `dashboard/` and `screenshots/`, and writes `dossier.json`. The program refuses to write output if its own gate checks fail: board validity, ledger lanes summing to the snapshot total, full watchlist coverage, and the size caps.

## Limitations

The size curve explains only part of peer market caps, so fitted values are order-of-magnitude. The snapshot is one fetch — a protocol may have launched since. Odds are cross-sectional propensities, not forecasts of any single launch. Verdicts price a typical mid-size farmer; a whale or a Sybil farm faces different math. Nothing here is financial advice.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22+, standard library only.

---

<sub>Entered on [make.fun](https://make.fun/?ref=desqb3zf&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
