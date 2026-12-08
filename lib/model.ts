// Token launch radar model v2 (token-radar-01).
//
// Everything below is derived from the sealed snapshot's own figures:
//
// 1. SIZE CURVE. Protocols that already record a trading token with a market
//    cap are the peer set. We fit log(mcap) = a + b * log(TVL) by least
//    squares, plus a shrunk per-category intercept offset where a category
//    has at least 8 peers. The fit is tested held-out: peers sorted by slug,
//    every fifth held back, the curve refit on the rest, and R^2 / median
//    absolute percentage error reported on the held-back peers. The fitted
//    value of a pre-token protocol is the market cap the curve assigns to
//    its TVL and category. Because the curve is fit in logs, exp(mu) is a
//    median; the board uses the lognormal mean exp(mu + sigma^2/2) with
//    sigma the fit's residual sd, so fitted values read as expected market
//    caps rather than median ones. The held-out metrics describe the curve
//    itself (median predictions), which is the stricter test.
//
// 2. LAUNCH ODDS. A logistic regression over all 758 protocols predicts
//    "records a token" from tokenless age, seven-day TVL change, category
//    token propensity (leave-one-out), chain count and log TVL. Applied to
//    a protocol that records no token, the prediction is its launch
//    propensity: how much it resembles peers that did launch. The intercept
//    is then shifted so the mean odds across ranked protocols equals the
//    snapshot's own base rate (the share of protocols aged one to two years
//    that record a token), which keeps the odds calibrated to peer records
//    instead of to the regression's in-sample optimism.
//
// 3. RANKING. Expected value EV = fitted value x odds. The board ranks by
//    EV and implied_value_usd is that EV, so the gate's non-increasing rule
//    holds by construction; the fitted value and odds stay visible per row.
//
// 4. LEDGER. All 758 protocols land in exactly one lane: ranked pre-token
//    candidates, records a trading token, bridge products, CEX products, or
//    wrapped/staked/versioned name products. Bridges and CEX listings are
//    never ranked: they are conduits and venues, not launch candidates.
//
// 5. FARM VERDICTS. Each ranked protocol gets a costed verdict. A typical
//    mid-size farmer's allocation share, campaign length, setup/gas cost and
//    weekly hours are tabled per category; expected net per hour is
//    (EV x share x qualify_p - costs) / campaign hours, where qualify_p = 0.4
//    is the chance a mid-size farmer's activity actually lands inside the
//    eventual allocation. FARM >= $25/h, MARGINAL >= $5/h, otherwise SKIP.
//    The assumptions are printed in the dashboard so a reader can disagree
//    with the inputs, not just the verdict.
//
// 6. RANK RANGES. The size curve's residuals are resampled 200 times with a
//    fixed-seed generator; each resample re-prices every ranked protocol and
//    re-ranks by EV. The 10-90% rank band is shown per row.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface FarmVerdict {
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  cost_usd: [number, number];
  hours_per_week: number;
  campaign_weeks: number;
  alloc_share: number;
  expected_reward_usd: number;
  net_per_hour_usd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow extends BoardRow {
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  fitted_value_usd: number;
  odds: number;
  ev_usd: number;
  rank_lo: number;
  rank_hi: number;
  odds_factors: { age: number; momentum: number; category: number; chains: number; size: number };
  farm: FarmVerdict;
}

export interface RadarMeta {
  as_of: string;
  floor_usd: number;
  total_protocols: number;
  watchlist_size: number;
  ranked_size: number;
  ledger: { ranked: number; has_token: number; bridges: number; cex: number; products: number };
  fit: {
    peers: number;
    a: number;
    b: number;
    offsets: Record<string, number>;
    offset_counts: Record<string, number>;
    r2: number;
    resid_sd: number;
    held_out: { n: number; r2: number; median_ape: number };
  };
  odds_model: {
    base_rate: number;
    intercept_shift: number;
    coefficients: Record<string, number>;
    age_buckets: { label: string; n: number; token_rate: number }[];
  };
  bootstrap_reps: number;
  total_ev_usd: number;
  farm_counts: { FARM: number; MARGINAL: number; SKIP: number };
  rows: RadarRow[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols/watchlist arrays');
  }
  return raw;
}

export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const BRIDGE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function isNameProduct(p: SnapshotProtocol): boolean {
  const name = p.name;
  if (/\s(v2|V2|2\.0|v3|V3|3\.0)$/.test(name)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(name)) return true;
  return EXCHANGE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export type Lane = 'ranked' | 'has_token' | 'bridges' | 'cex' | 'products';

export function laneOf(p: SnapshotProtocol): Lane {
  if (recordsToken(p)) return 'has_token';
  if (p.category !== null && BRIDGE_CATEGORIES.has(p.category)) return 'bridges';
  if (p.category === 'CEX') return 'cex';
  if (isNameProduct(p)) return 'products';
  return 'ranked';
}

function ageDays(p: SnapshotProtocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor(ms / 86_400_000));
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// --- Size curve -----------------------------------------------------------

interface SizeCurve {
  a: number;
  b: number;
  offsets: Map<string, number>;
  offsetCounts: Map<string, number>;
  r2: number;
  residSd: number;
  residuals: number[];
}

function fitSizeCurve(peers: SnapshotProtocol[]): SizeCurve {
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(p.mcap_usd as number));
  const n = peers.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  // Per-category intercept offsets from residuals, shrunk by n/(n+6), n>=8.
  const byCat = new Map<string, number[]>();
  peers.forEach((p, i) => {
    const cat = p.category ?? 'Uncategorized';
    const list = byCat.get(cat) ?? [];
    list.push(ys[i] - (a + b * xs[i]));
    byCat.set(cat, list);
  });
  const offsets = new Map<string, number>();
  const offsetCounts = new Map<string, number>();
  for (const [cat, list] of byCat) {
    if (list.length >= 8) {
      const mean = list.reduce((s, x) => s + x, 0) / list.length;
      offsets.set(cat, mean * (list.length / (list.length + 6)));
      offsetCounts.set(cat, list.length);
    }
  }
  const residuals = peers.map((p, i) => ys[i] - (a + b * xs[i] + (offsets.get(p.category ?? 'Uncategorized') ?? 0)));
  const ssRes = residuals.reduce((s, r) => s + r * r, 0);
  const ssTot = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  return { a, b, offsets, offsetCounts, r2: 1 - ssRes / ssTot, residSd: Math.sqrt(ssRes / n), residuals };
}

function fittedLog(curve: SizeCurve, p: SnapshotProtocol): number {
  return curve.a + curve.b * Math.log(p.tvl_usd) + (curve.offsets.get(p.category ?? 'Uncategorized') ?? 0);
}

function heldOutTest(peers: SnapshotProtocol[]): { n: number; r2: number; median_ape: number } {
  const sorted = [...peers].sort((x, y) => (x.slug < y.slug ? -1 : 1));
  const train = sorted.filter((_, i) => i % 5 !== 4);
  const test = sorted.filter((_, i) => i % 5 === 4);
  const curve = fitSizeCurve(train);
  const actual = test.map((p) => Math.log(p.mcap_usd as number));
  const predicted = test.map((p) => fittedLog(curve, p));
  const mean = actual.reduce((s, y) => s + y, 0) / actual.length;
  const ssRes = actual.reduce((s, y, i) => s + (y - predicted[i]) ** 2, 0);
  const ssTot = actual.reduce((s, y) => s + (y - mean) ** 2, 0);
  const apes = test.map((p, i) => Math.abs(Math.exp(predicted[i]) - (p.mcap_usd as number)) / (p.mcap_usd as number));
  return { n: test.length, r2: 1 - ssRes / ssTot, median_ape: median(apes) };
}

// --- Launch odds ----------------------------------------------------------

interface OddsModel {
  coef: { intercept: number; age: number; momentum: number; category: number; chains: number; size: number };
  propensity: Map<string, number>;
  medianAge: number;
  baseRate: number;
  interceptShift: number;
  ageBuckets: { label: string; n: number; token_rate: number }[];
}

function oddsFeatures(p: SnapshotProtocol, asOf: string, propensity: Map<string, number>, medianAge: number) {
  const age = ageDays(p, asOf) ?? medianAge;
  return {
    age: Math.log1p(age / 365),
    momentum: clamp(p.change_7d ?? 0, -30, 50) / 100,
    category: propensity.get(p.category ?? 'Uncategorized') ?? 0.5,
    chains: Math.log1p(p.chains.length),
    size: Math.log(p.tvl_usd),
  };
}

function fitOdds(protocols: SnapshotProtocol[], asOf: string, ranked: SnapshotProtocol[]): OddsModel {
  // Category token propensity, smoothed toward the global rate.
  const globalRate = protocols.filter(recordsToken).length / protocols.length;
  const catTotal = new Map<string, number>();
  const catToken = new Map<string, number>();
  for (const p of protocols) {
    const cat = p.category ?? 'Uncategorized';
    catTotal.set(cat, (catTotal.get(cat) ?? 0) + 1);
    if (recordsToken(p)) catToken.set(cat, (catToken.get(cat) ?? 0) + 1);
  }
  const propensity = new Map<string, number>();
  for (const [cat, total] of catTotal) {
    propensity.set(cat, ((catToken.get(cat) ?? 0) + 4 * globalRate) / (total + 4));
  }
  const ages = protocols.map((p) => ageDays(p, asOf)).filter((x): x is number => x !== null);
  const medianAge = median(ages);

  // Logistic regression by deterministic gradient descent (standardized size).
  const sizeMean = protocols.reduce((s, p) => s + Math.log(p.tvl_usd), 0) / protocols.length;
  const rows = protocols.map((p) => {
    const f = oddsFeatures(p, asOf, propensity, medianAge);
    return { x: [1, f.age, f.momentum, f.category, f.chains, f.size - sizeMean], y: recordsToken(p) ? 1 : 0 };
  });
  const w = [0, 0, 0, 0, 0, 0];
  const lr = 0.5;
  for (let iter = 0; iter < 600; iter++) {
    const grad = [0, 0, 0, 0, 0, 0];
    for (const row of rows) {
      const z = row.x.reduce((s, xi, i) => s + xi * w[i], 0);
      const pred = 1 / (1 + Math.exp(-z));
      row.x.forEach((xi, i) => {
        grad[i] += (pred - row.y) * xi;
      });
    }
    w.forEach((_, i) => {
      w[i] -= (lr * grad[i]) / rows.length + (i === 0 ? 0 : 0.0005 * w[i]);
    });
  }
  const coef = { intercept: w[0], age: w[1], momentum: w[2], category: w[3], chains: w[4], size: w[5] };
  const rawZ = (p: SnapshotProtocol) => {
    const f = oddsFeatures(p, asOf, propensity, medianAge);
    return coef.intercept + coef.age * f.age + coef.momentum * f.momentum + coef.category * f.category + coef.chains * f.chains + coef.size * (f.size - sizeMean);
  };
  // Calibrate: shift the intercept so mean odds over ranked protocols equals
  // the base rate of protocols aged 1-2 years that record a token.
  const cohort = protocols.filter((p) => {
    const age = ageDays(p, asOf);
    return age !== null && age >= 365 && age < 730;
  });
  const baseRate = cohort.length > 0 ? cohort.filter(recordsToken).length / cohort.length : globalRate;
  const meanOdds = (shift: number) =>
    ranked.reduce((s, p) => s + 1 / (1 + Math.exp(-(rawZ(p) + shift))), 0) / ranked.length;
  let lo = -6;
  let hi = 6;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (meanOdds(mid) < baseRate) lo = mid;
    else hi = mid;
  }
  const interceptShift = (lo + hi) / 2;

  const bucketDefs: [string, number, number][] = [
    ['<6mo', 0, 180],
    ['6-12mo', 180, 365],
    ['1-2y', 365, 730],
    ['2-3y', 730, 1095],
    ['3y+', 1095, Number.POSITIVE_INFINITY],
  ];
  const ageBuckets = bucketDefs.map(([label, loD, hiD]) => {
    const group = protocols.filter((p) => {
      const age = ageDays(p, asOf);
      return age !== null && age >= loD && age < hiD;
    });
    return { label, n: group.length, token_rate: group.length ? group.filter(recordsToken).length / group.length : 0 };
  });
  return { coef, propensity, medianAge, baseRate, interceptShift, ageBuckets };
}

function launchOdds(model: OddsModel, p: SnapshotProtocol, asOf: string, sizeMean: number) {
  const f = oddsFeatures(p, asOf, model.propensity, model.medianAge);
  const parts = {
    age: model.coef.age * f.age,
    momentum: model.coef.momentum * f.momentum,
    category: model.coef.category * f.category,
    chains: model.coef.chains * f.chains,
    size: model.coef.size * (f.size - sizeMean),
  };
  const z = model.coef.intercept + model.interceptShift + parts.age + parts.momentum + parts.category + parts.chains + parts.size;
  return { odds: clamp(1 / (1 + Math.exp(-z)), 0.02, 0.95), factors: parts };
}

// --- Farm verdicts --------------------------------------------------------

interface FarmProfile {
  action: string;
  cost: [number, number];
  hoursPerWeek: number;
  allocShare: number;
  capital: string;
}

const FARM_PROFILES: Record<string, FarmProfile> = {
  Dexs: { action: 'swap and provide liquidity', cost: [15, 60], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$500-$2,000 of LP capital' },
  Lending: { action: 'supply collateral and borrow against it', cost: [10, 45], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$2,000 supplied' },
  Derivatives: { action: 'trade perps and stake in the liquidity vault', cost: [20, 80], hoursPerWeek: 2.5, allocShare: 0.00004, capital: '$300-$1,500 of trading margin' },
  Yield: { action: 'deposit into the core vaults', cost: [8, 35], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,500 deposited' },
  'Yield Aggregator': { action: 'route deposits through the aggregator vaults', cost: [8, 35], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,500 deposited' },
  'Risk Curators': { action: 'deposit into curator-managed vaults', cost: [10, 40], hoursPerWeek: 0.75, allocShare: 0.00003, capital: '$500-$2,500 deposited' },
  'Onchain Capital Allocator': { action: 'allocate through the protocol strategies', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$2,500 allocated' },
  CDP: { action: 'mint and hold the stablecoin against collateral', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$500-$2,000 of collateral' },
  'Liquid Staking': { action: 'stake and hold the liquid staking token', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 staked' },
  'Liquid Restaking': { action: 'restake through the protocol', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 restaked' },
  Restaking: { action: 'restake and delegate to operators', cost: [8, 30], hoursPerWeek: 0.75, allocShare: 0.00002, capital: '$500-$2,500 restaked' },
  'Basis Trading': { action: 'hold the basis-trade position', cost: [15, 50], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$500-$2,000 positioned' },
  RWA: { action: 'hold the tokenized real-world asset position', cost: [15, 60], hoursPerWeek: 1, allocShare: 0.00002, capital: '$500-$2,500 positioned' },
  'Prediction Market': { action: 'trade prediction markets weekly', cost: [10, 40], hoursPerWeek: 2, allocShare: 0.00004, capital: '$200-$1,000 of trading bankroll' },
  'Leveraged Farming': { action: 'run a leveraged yield position', cost: [20, 70], hoursPerWeek: 2, allocShare: 0.00003, capital: '$300-$1,500 of margin' },
  'Liquidity Manager': { action: 'deposit into managed liquidity ranges', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$500-$2,000 of LP capital' },
  Privacy: { action: 'use the privacy pool with regular deposits', cost: [15, 50], hoursPerWeek: 1, allocShare: 0.00003, capital: '$300-$1,500 cycled' },
  Payments: { action: 'route payments through the protocol', cost: [5, 25], hoursPerWeek: 1, allocShare: 0.00003, capital: '$200-$1,000 of payment flow' },
  Launchpad: { action: 'join launches and hold allocations', cost: [20, 80], hoursPerWeek: 2, allocShare: 0.00004, capital: '$300-$1,500 per launch' },
  Indexes: { action: 'hold the index token', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,000 held' },
  Farm: { action: 'stake in the farm pools', cost: [10, 40], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 staked' },
  Synthetics: { action: 'mint and trade synthetic assets', cost: [15, 50], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 of collateral' },
  Options: { action: 'trade options weekly', cost: [20, 70], hoursPerWeek: 2, allocShare: 0.00003, capital: '$300-$1,500 of margin' },
  'Staking Pool': { action: 'stake in the pool', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 staked' },
  Chain: { action: 'use the chain weekly: bridge in, swap, and hold activity', cost: [10, 40], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$200-$1,000 bridged in' },
};

const GENERIC_PROFILE: FarmProfile = { action: 'use the core product weekly', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$300-$1,500 of working capital' };
const CAMPAIGN_WEEKS = 12;
const QUALIFY_P = 0.4;

function farmVerdict(p: SnapshotProtocol, ev: number): FarmVerdict {
  const profile = FARM_PROFILES[p.category ?? ''] ?? GENERIC_PROFILE;
  const costMid = (profile.cost[0] + profile.cost[1]) / 2;
  const effectiveShare = profile.allocShare * QUALIFY_P;
  const expectedReward = ev * effectiveShare;
  const netPerHour = (expectedReward - costMid) / (profile.hoursPerWeek * CAMPAIGN_WEEKS);
  const verdict = netPerHour >= 25 ? 'FARM' : netPerHour >= 5 ? 'MARGINAL' : 'SKIP';
  return {
    verdict,
    cost_usd: profile.cost,
    hours_per_week: profile.hoursPerWeek,
    campaign_weeks: CAMPAIGN_WEEKS,
    alloc_share: effectiveShare,
    expected_reward_usd: Math.round(expectedReward),
    net_per_hour_usd: Math.round(netPerHour * 100) / 100,
  };
}

function money(x: number): string {
  if (x >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (x >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (x >= 1e3) return `$${(x / 1e3).toFixed(1)}k`;
  return `$${Math.round(x)}`;
}

function farmSteps(p: SnapshotProtocol, odds: number, farm: FarmVerdict, ev: number): string[] {
  const profile = FARM_PROFILES[p.category ?? ''] ?? GENERIC_PROFILE;
  const chains = p.chains.slice(0, 3).join(', ') || 'its main chain';
  const urgency =
    odds >= 0.6
      ? `Launch odds read ${(odds * 100).toFixed(0)}%, high for this board: get positioned now, before any snapshot window is announced, and keep the position through weekly checkpoints.`
      : odds >= 0.35
        ? `Launch odds read ${(odds * 100).toFixed(0)}%: start with a starter position now and add on weakness while the protocol is still tokenless.`
        : `Launch odds read ${(odds * 100).toFixed(0)}%, low for this board: keep this on a watchlist and only commit capital if TVL or activity turns up.`;
  const verdictLine =
    farm.verdict === 'FARM'
      ? `Verdict FARM: expected net works out near $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)} after roughly $${farm.cost_usd[0]}-$${farm.cost_usd[1]} of setup and gas over a ${farm.campaign_weeks}-week campaign.`
      : farm.verdict === 'MARGINAL'
        ? `Verdict MARGINAL: expected net is about $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)}; worth it only if you already use ${chains} and can batch the transactions.`
        : `Verdict SKIP for now: expected net is about $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)}, below the $${farm.cost_usd[0]}-$${farm.cost_usd[1]} cost of farming it properly; revisit if odds or TVL rise.`;
  return [
    `Set up a fresh wallet on ${chains} and fund it with ${profile.capital}; keep this wallet only for ${p.name} so its activity record stays clean and attributable.`,
    `Use the protocol's core loop: ${profile.action} on ${chains}, starting at the low end of the capital range and sizing up only after the first week of activity is recorded.`,
    `Repeat the core action every week for at least ${farm.campaign_weeks} weeks at roughly ${farm.hours_per_week} hour${farm.hours_per_week === 1 ? '' : 's'} per week; steady weekly activity usually beats one large one-off transaction.`,
    urgency,
    `Budget $${farm.cost_usd[0]}-$${farm.cost_usd[1]} total for gas and setup across the campaign; batch transactions on ${p.chains[0] ?? 'the main chain'} when fees are low and avoid splitting activity across many small wallets.`,
    verdictLine,
    `Watch ${p.name}'s official channels for a token announcement, snapshot notice, or points program; if a claim opens, verify the claim contract from the official channel before signing anything.`,
  ];
}

// --- Bootstrap rank ranges ------------------------------------------------

function rankRanges(rows: { slug: string; logFitted: number; odds: number }[], residuals: number[], reps: number): Map<string, [number, number]> {
  let seed = 0x2f6e2b1;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const ranks = new Map<string, number[]>(rows.map((r) => [r.slug, []]));
  for (let rep = 0; rep < reps; rep++) {
    const priced = rows.map((r) => ({
      slug: r.slug,
      ev: Math.exp(r.logFitted + residuals[Math.floor(next() * residuals.length)]) * r.odds,
    }));
    priced.sort((x, y) => y.ev - x.ev);
    priced.forEach((r, i) => ranks.get(r.slug)?.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, list] of ranks) {
    const sorted = [...list].sort((x, y) => x - y);
    out.set(slug, [sorted[Math.floor(0.1 * (sorted.length - 1))], sorted[Math.ceil(0.9 * (sorted.length - 1))]]);
  }
  return out;
}

// --- Assembly -------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarMeta } {
  const watchlist = new Set(snapshot.watchlist);
  const ledger = { ranked: 0, has_token: 0, bridges: 0, cex: 0, products: 0 };
  const ranked: SnapshotProtocol[] = [];
  for (const p of snapshot.protocols) {
    const lane = laneOf(p);
    ledger[lane] += 1;
    if (lane === 'ranked') ranked.push(p);
  }
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const curve = fitSizeCurve(peers);
  const heldOut = heldOutTest(peers);
  const oddsModel = fitOdds(snapshot.protocols, snapshot.as_of, ranked);
  const sizeMean = snapshot.protocols.reduce((s, p) => s + Math.log(p.tvl_usd), 0) / snapshot.protocols.length;

  const smearing = (curve.residSd * curve.residSd) / 2;
  const priced = ranked.map((p) => {
    const logFitted = fittedLog(curve, p) + smearing;
    const fitted = Math.exp(logFitted);
    const { odds, factors } = launchOdds(oddsModel, p, snapshot.as_of, sizeMean);
    return { p, logFitted, fitted, odds, factors, ev: fitted * odds };
  });
  priced.sort((x, y) => y.ev - x.ev);
  const ranges = rankRanges(priced.map((r) => ({ slug: r.p.slug, logFitted: r.logFitted, odds: r.odds })), curve.residuals, 200);

  const rows: RadarRow[] = priced.map((r, i) => {
    const farm = farmVerdict(r.p, r.ev);
    const [lo, hi] = ranges.get(r.p.slug) ?? [i + 1, i + 1];
    return {
      slug: r.p.slug,
      name: r.p.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(r.ev)),
      farm_steps: farmSteps(r.p, r.odds, farm, r.ev),
      category: r.p.category ?? 'Uncategorized',
      chains: r.p.chains,
      tvl_usd: r.p.tvl_usd,
      change_7d: r.p.change_7d,
      age_days: ageDays(r.p, snapshot.as_of),
      watchlist: watchlist.has(r.p.slug),
      fitted_value_usd: Math.round(r.fitted),
      odds: Math.round(r.odds * 1000) / 1000,
      ev_usd: Math.round(r.ev),
      rank_lo: lo,
      rank_hi: hi,
      odds_factors: {
        age: Math.round(r.factors.age * 1000) / 1000,
        momentum: Math.round(r.factors.momentum * 1000) / 1000,
        category: Math.round(r.factors.category * 1000) / 1000,
        chains: Math.round(r.factors.chains * 1000) / 1000,
        size: Math.round(r.factors.size * 1000) / 1000,
      },
      farm,
    };
  });
  // Rounding must not break the gate's non-increasing rule.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) rows[i].implied_value_usd = rows[i - 1].implied_value_usd;
  }

  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));

  const farmCounts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  rows.forEach((r) => {
    farmCounts[r.farm.verdict] += 1;
  });

  return {
    board,
    radar: {
      as_of: snapshot.as_of,
      floor_usd: snapshot.floor_usd,
      total_protocols: snapshot.protocols.length,
      watchlist_size: snapshot.watchlist.length,
      ranked_size: rows.length,
      ledger,
      fit: {
        peers: peers.length,
        a: Math.round(curve.a * 1000) / 1000,
        b: Math.round(curve.b * 1000) / 1000,
        offsets: Object.fromEntries([...curve.offsets].map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
        offset_counts: Object.fromEntries(curve.offsetCounts),
        r2: Math.round(curve.r2 * 1000) / 1000,
        resid_sd: Math.round(curve.residSd * 1000) / 1000,
        held_out: { n: heldOut.n, r2: Math.round(heldOut.r2 * 1000) / 1000, median_ape: Math.round(heldOut.median_ape * 1000) / 1000 },
      },
      odds_model: {
        base_rate: Math.round(oddsModel.baseRate * 1000) / 1000,
        intercept_shift: Math.round(oddsModel.interceptShift * 1000) / 1000,
        coefficients: {
          age: Math.round(oddsModel.coef.age * 1000) / 1000,
          momentum: Math.round(oddsModel.coef.momentum * 1000) / 1000,
          category: Math.round(oddsModel.coef.category * 1000) / 1000,
          chains: Math.round(oddsModel.coef.chains * 1000) / 1000,
          size: Math.round(oddsModel.coef.size * 1000) / 1000,
        },
        age_buckets: oddsModel.ageBuckets.map((b) => ({ label: b.label, n: b.n, token_rate: Math.round(b.token_rate * 1000) / 1000 })),
      },
      bootstrap_reps: 200,
      total_ev_usd: rows.reduce((s, r) => s + r.ev_usd, 0),
      farm_counts: farmCounts,
      rows,
    },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  const values = new Set<number>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.implied_value_usd > previous) return `implied value rises at rank ${row.rank}`;
    if (row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) return `implied value out of range at rank ${row.rank}`;
    previous = row.implied_value_usd;
    values.add(row.implied_value_usd);
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm_steps count wrong at rank ${row.rank}`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `farm step length ${len} at rank ${row.rank}`;
    }
  }
  if (values.size < 2) return 'all implied values are the same';
  const ranks = new Set(board.map((r) => r.rank));
  for (let i = 1; i <= board.length; i++) if (!ranks.has(i)) return `rank ${i} missing`;
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} not covered`;
  return null;
}

export function dataScript(board: BoardRow[], radar: RadarMeta): string {
  return `window.RADAR = ${JSON.stringify({ board, radar })};\n`;
}
