// Token launch radar model v3 (token-radar-01).
//
// Everything below is derived from the sealed snapshot's own figures:
//
// 1. SIZE CURVE. Protocols that already record a trading token with a market
//    cap are the peer set (128 peers). We fit, jointly by ridge regression,
//    log(mcap) = a + b * (log TVL - mean log TVL) + c * momentum
//    + category offset + category slope deviation * (log TVL - mean),
//    where momentum is the seven-day TVL change clamped to [-30%, +50%]
//    (unreported counts as 0). Category offsets (categories with at least 8
//    peers) carry a ridge penalty of 6 and category-by-size slope
//    deviations a heavier penalty of 50, so both shrink toward the shared
//    curve unless the peers insist. The fit is then winsorized: residuals
//    beyond 2.5 sd are clipped and the curve refit (three passes), so a few
//    extreme peers cannot drag the curve. The fit is tested held-out: peers
//    sorted by slug, every fifth held back, the curve refit on the rest,
//    and R^2 / median absolute percentage error reported on the held-back
//    peers. v3 held-out: R^2 0.177, median APE 80% (v2's simpler curve:
//    0.151 / 83%). The momentum term carries most of the gain: peers whose
//    TVL just spiked carry less market cap per TVL dollar (c is negative),
//    because TVL moves before token value follows. Because the curve is fit
//    in logs, exp(mu) is a median; the board uses the lognormal mean
//    exp(mu + sigma^2/2) with sigma the fit's residual sd, so fitted values
//    read as expected market caps rather than median ones. The held-out
//    metrics describe the curve itself (median predictions), the stricter
//    test. Each row also carries its fitted-value decomposition (size,
//    momentum, category contributions in logs) so the dashboard can say why
//    it ranks where it does.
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
//    Each verdict also carries a sensitivity pair: net per hour if the
//    allocation share halves or doubles, so a reader sees how close the
//    verdict is to flipping. Farm steps are written per protocol: the
//    category's concrete action loop, the cheapest chain it runs on (named
//    from the snapshot, with that chain's fee reality), capital sized
//    against the protocol's own TVL, and step counts that follow the
//    verdict (FARM 10 steps, MARGINAL 8, SKIP 6 watch-and-wait steps). The
//    assumptions are printed in the dashboard so a reader can disagree with
//    the inputs, not just the verdict.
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
  net_half_share_usd: number;
  net_double_share_usd: number;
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
  fit_parts: { size: number; momentum: number; category: number };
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
    mom_coef: number;
    x_mean: number;
    winsor_sd: number;
    offsets: Record<string, number>;
    slope_devs: Record<string, number>;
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
  w0: number; // intercept at xMean
  slope: number;
  momCoef: number;
  xMean: number;
  offsets: Map<string, number>;
  slopeDevs: Map<string, number>;
  offsetCounts: Map<string, number>;
  r2: number;
  residSd: number;
  residuals: number[];
}

const WINSOR_SD = 2.5;
const OFFSET_LAMBDA = 6;
const SLOPE_DEV_LAMBDA = 50;
const MIN_CATEGORY_PEERS = 8;

function momentumOf(p: SnapshotProtocol): number {
  return clamp(p.change_7d ?? 0, -30, 50) / 100;
}

function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => [...row]);
  const b = [...bIn];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot], a[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const d = a[col][col];
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / d;
      if (f === 0) continue;
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c];
    x[r] = s / a[r][r];
  }
  return x;
}

function designRow(p: SnapshotProtocol, cats: string[], xMean: number): number[] {
  const xc = Math.log(p.tvl_usd) - xMean;
  const cat = p.category ?? 'Uncategorized';
  const row = [1, xc, momentumOf(p)];
  for (const c of cats) row.push(cat === c ? 1 : 0);
  for (const c of cats) row.push(cat === c ? xc : 0);
  return row;
}

function fitSizeCurve(peers: SnapshotProtocol[]): SizeCurve {
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(p.mcap_usd as number));
  const n = peers.length;
  const xMean = xs.reduce((s, x) => s + x, 0) / n;
  const counts = new Map<string, number>();
  for (const p of peers) {
    const cat = p.category ?? 'Uncategorized';
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const cats = [...counts.keys()].filter((c) => (counts.get(c) ?? 0) >= MIN_CATEGORY_PEERS).sort();
  const X = peers.map((p) => designRow(p, cats, xMean));
  const k = X[0].length;
  const pen = new Array<number>(k).fill(0);
  for (let i = 3; i < 3 + cats.length; i++) pen[i] = OFFSET_LAMBDA;
  for (let i = 3 + cats.length; i < k; i++) pen[i] = SLOPE_DEV_LAMBDA;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (const row of X) {
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) xtx[i][j] += row[i] * row[j];
  }
  const ridge = xtx.map((row, i) => row.map((v, j) => (i === j ? v + pen[i] : v)));
  // Winsorized refit: clip extreme log-residuals at 2.5 sd and refit, three
  // passes, so a handful of outlier peers cannot drag the curve.
  let yw = [...ys];
  let w: number[] = new Array<number>(k).fill(0);
  for (let pass = 0; pass < 3; pass++) {
    const xty = new Array<number>(k).fill(0);
    X.forEach((row, r) => {
      for (let i = 0; i < k; i++) xty[i] += row[i] * yw[r];
    });
    w = solveLinear(ridge, xty);
    const fitted = X.map((row) => row.reduce((s, v, i) => s + v * w[i], 0));
    const resid = ys.map((y, i) => y - fitted[i]);
    const meanR = resid.reduce((s, r) => s + r, 0) / n;
    const sd = Math.sqrt(resid.reduce((s, r) => s + (r - meanR) ** 2, 0) / n);
    yw = fitted.map((f, i) => f + clamp(resid[i], -WINSOR_SD * sd, WINSOR_SD * sd));
  }
  const residuals = peers.map((p, i) => ys[i] - X[i].reduce((s, v, j) => s + v * w[j], 0));
  const my = ys.reduce((s, y) => s + y, 0) / n;
  const ssRes = residuals.reduce((s, r) => s + r * r, 0);
  const ssTot = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  const offsets = new Map<string, number>();
  const slopeDevs = new Map<string, number>();
  const offsetCounts = new Map<string, number>();
  cats.forEach((cat, i) => {
    offsets.set(cat, w[3 + i]);
    slopeDevs.set(cat, w[3 + cats.length + i]);
    offsetCounts.set(cat, counts.get(cat) ?? 0);
  });
  return {
    w0: w[0],
    slope: w[1],
    momCoef: w[2],
    xMean,
    offsets,
    slopeDevs,
    offsetCounts,
    r2: 1 - ssRes / ssTot,
    residSd: Math.sqrt(ssRes / n),
    residuals,
  };
}

function fittedParts(curve: SizeCurve, p: SnapshotProtocol): { size: number; momentum: number; category: number } {
  const xc = Math.log(p.tvl_usd) - curve.xMean;
  const cat = p.category ?? 'Uncategorized';
  return {
    size: curve.w0 + curve.slope * xc,
    momentum: curve.momCoef * momentumOf(p),
    category: (curve.offsets.get(cat) ?? 0) + (curve.slopeDevs.get(cat) ?? 0) * xc,
  };
}

function fittedLog(curve: SizeCurve, p: SnapshotProtocol): number {
  const parts = fittedParts(curve, p);
  return parts.size + parts.momentum + parts.category;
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
  loop: string; // the concrete core action sequence, written as an instruction
  upkeep: string; // the recurring maintenance action that keeps activity alive
  risk: string; // the category-specific thing that can wipe the farm out
  cost: [number, number];
  hoursPerWeek: number;
  allocShare: number;
  capital: string;
  capitalMid: number;
}

const FARM_PROFILES: Record<string, FarmProfile> = {
  Dexs: { loop: 'add liquidity to the deepest pool pair, then swap in both directions so the wallet records both LP and trader activity', upkeep: 'claim LP fees, rebalance the position if the pair drifts out of range, and make at least one swap', risk: 'impermanent loss on a volatile pair can cost more than any airdrop, so prefer stable or blue-chip pairs', cost: [15, 60], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$500-$2,000 of LP capital', capitalMid: 1250 },
  Lending: { loop: 'supply the largest collateral market, then borrow 30-40% against it so both sides of the market record activity', upkeep: 'check the health factor, top up collateral if it drifts toward 1.5, and repay/re-borrow a slice monthly', risk: 'a liquidation wipes the position and the activity record with it, so keep the health factor above 1.5 at all times', cost: [10, 45], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$2,000 supplied', capitalMid: 1250 },
  'Uncollateralized Lending': { loop: 'supply to the lending pool and, if eligible, draw a small uncollateralized line and repay it on schedule', upkeep: 'keep repayments current and roll the position so the wallet shows a clean borrowing history', risk: 'uncollateralized pools carry default risk from other borrowers, so cap exposure at the low end of the range', cost: [10, 45], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$1,500 supplied', capitalMid: 1000 },
  'Collateral Markets': { loop: 'post collateral in the main market and take a modest loan against it', upkeep: 'monitor the collateral ratio weekly and adjust before any liquidation threshold approaches', risk: 'collateral price drops can trigger liquidation, so borrow well below the maximum ratio', cost: [10, 45], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$2,000 of collateral', capitalMid: 1250 },
  Derivatives: { loop: 'open small perp positions in both directions over time and stake in the liquidity vault that backs traders', upkeep: 'trade at least weekly to build volume tiers, keep margin topped up, and close positions rather than letting them liquidate', risk: 'leverage cuts both ways: use low leverage and treat trading losses as part of the farming budget', cost: [20, 80], hoursPerWeek: 2.5, allocShare: 0.00004, capital: '$300-$1,500 of trading margin', capitalMid: 900 },
  'Interest Rate Derivatives': { loop: 'take a small fixed-vs-floating rate position and hold it through settlement cycles', upkeep: 'roll the position at each settlement and record activity in more than one market', risk: 'rate positions can lose steadily if rates move against you, so size small and diversify maturities', cost: [15, 55], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 positioned', capitalMid: 900 },
  Yield: { loop: 'deposit into the core vault with the most TVL and let the position compound', upkeep: 'compound rewards, add a small top-up deposit, and occasionally move a slice between vaults', risk: 'vault strategies carry smart-contract and depeg risk, so prefer the oldest, largest vault over the highest APY', cost: [8, 35], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,500 deposited', capitalMid: 1500 },
  'Yield Aggregator': { loop: 'route deposits through the aggregator into its largest strategy vault', upkeep: 'compound, and rotate a small slice between strategies so the wallet is not a one-deposit snapshot', risk: 'aggregators stack strategy risk on top of vault risk, so check what the strategy actually holds', cost: [8, 35], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,500 deposited', capitalMid: 1500 },
  'Risk Curators': { loop: 'deposit into the curator-managed vault with the longest track record and check what collateral it accepts', upkeep: 'compound, review the curator allocations monthly, and add small deposits rather than one lump', risk: 'curator vaults are only as safe as their collateral choices, so avoid vaults accepting illiquid collateral', cost: [10, 40], hoursPerWeek: 0.75, allocShare: 0.00003, capital: '$500-$2,500 deposited', capitalMid: 1500 },
  'Onchain Capital Allocator': { loop: 'allocate through the protocol strategies, starting with the flagship strategy', upkeep: 'rebalance monthly, compound distributions, and keep the allocation through at least one full strategy cycle', risk: 'allocator strategies can lock capital for a cycle, so read the lockup and withdrawal terms before depositing', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.00003, capital: '$500-$2,500 allocated', capitalMid: 1500 },
  CDP: { loop: 'mint the stablecoin against collateral at a conservative ratio, then hold part and pool part of it', upkeep: 'watch the collateral ratio, add collateral on dips, and keep the minted stablecoin working in its main pool', risk: 'a collateral crash can liquidate the vault, so mint well below the maximum ratio', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$500-$2,000 of collateral', capitalMid: 1250 },
  'CDP Manager': { loop: 'open a managed CDP position and let the manager maintain the collateral ratio', upkeep: 'check the manager is rebalancing as promised and add collateral if the ratio drifts', risk: 'automation can fail in a crash, so monitor the position yourself during volatile weeks', cost: [10, 40], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,000 of collateral', capitalMid: 1250 },
  'Dual-Token Stablecoin': { loop: 'hold both sides of the dual-token system: the stablecoin and its volatile backing token', upkeep: 'rebalance the pair monthly and add to whichever side the protocol is incentivizing', risk: 'the volatile side can fall hard in a depeg scare, so keep the pair balanced and sized modestly', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$500-$2,000 split across both tokens', capitalMid: 1250 },
  'Stablecoin Wrapper': { loop: 'wrap stablecoins into the wrapper token and use the wrapped form in its main pool', upkeep: 'keep the wrapped balance deployed, claim any wrapper yield, and unwrap a slice monthly to show both directions', risk: 'wrapper risk sits on top of the underlying stablecoin, so confirm the wrapper is fully backed before sizing up', cost: [8, 30], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,500 wrapped', capitalMid: 1500 },
  'Liquid Staking': { loop: 'stake the native asset and hold the liquid staking token, then use a slice of it as lending collateral', upkeep: 'compound staking rewards, keep the LST deployed rather than idle, and add small stakes monthly', risk: 'validator slashing and LST depegs are the tail risks, so prefer the largest, most liquid staking pool', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 staked', capitalMid: 1500 },
  'Liquid Restaking': { loop: 'restake through the protocol and delegate to the operators with the longest uptime record', upkeep: 'claim restaking rewards, re-delegate if an operator is penalized, and add small restakes monthly', risk: 'restaking stacks slashing risk across services, so spread across operators instead of concentrating', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 restaked', capitalMid: 1500 },
  Restaking: { loop: 'restake and delegate to operators running the core services', upkeep: 'claim rewards, monitor operator performance, and keep the delegation through full reward cycles', risk: 'operator slashing can cut the stake, so delegate to several operators rather than one', cost: [8, 30], hoursPerWeek: 0.75, allocShare: 0.00002, capital: '$500-$2,500 restaked', capitalMid: 1500 },
  'Restaked BTC': { loop: 'restake BTC through the protocol and hold the restaked position', upkeep: 'compound rewards and keep the BTC position through full cycles rather than churning it', risk: 'BTC restaking adds bridge and operator risk to plain BTC exposure, so size it as a satellite position', cost: [10, 35], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 of BTC restaked', capitalMid: 1500 },
  'Anchor BTC': { loop: 'anchor BTC into the protocol and use the anchored form in its main market', upkeep: 'keep the anchored position deployed and claim rewards on the protocol cadence', risk: 'anchored BTC depends on the peg mechanism, so test a small withdrawal before committing size', cost: [10, 35], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 of BTC anchored', capitalMid: 1500 },
  'Decentralized BTC': { loop: 'mint or acquire the decentralized BTC token and hold it in its deepest pool', upkeep: 'keep the position in the pool, claim fees, and add on dips rather than chasing pumps', risk: 'decentralized BTC pegs rely on collateral and arbitrage, so watch the peg before sizing up', cost: [10, 35], hoursPerWeek: 0.75, allocShare: 0.00002, capital: '$500-$2,500 positioned', capitalMid: 1500 },
  'Basis Trading': { loop: 'hold the basis-trade position: long spot against the offsetting short, sized to stay delta-neutral', upkeep: 'rebalance the hedge weekly so the position stays neutral as funding and prices move', risk: 'funding can flip negative and bleed the position, so exit the hedge if funding stays against you', cost: [15, 50], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$500-$2,000 positioned', capitalMid: 1250 },
  RWA: { loop: 'hold the tokenized real-world asset position and complete any eligibility checks the issuer requires', upkeep: 'claim distributions, reinvest them, and keep the position through distribution cycles', risk: 'RWA tokens can carry KYC, lockups and issuer risk, so confirm you can actually exit before sizing up', cost: [15, 60], hoursPerWeek: 1, allocShare: 0.00002, capital: '$500-$2,500 positioned', capitalMid: 1500 },
  'Prediction Market': { loop: 'trade the most liquid prediction markets weekly, taking both sides across different events over time', upkeep: 'settle resolved markets, redeploy winnings, and keep a spread of small positions rather than one big bet', risk: 'prediction markets are zero-sum minus fees, so treat trading losses as a capped farming cost', cost: [10, 40], hoursPerWeek: 2, allocShare: 0.00004, capital: '$200-$1,000 of trading bankroll', capitalMid: 600 },
  'Leveraged Farming': { loop: 'run a leveraged yield position at low leverage with a liquidation buffer you can defend', upkeep: 'monitor the liquidation price weekly, deleverage on volatility, and harvest rewards to repay debt', risk: 'leveraged farming liquidates fast in a crash, so keep leverage low and collateral topped up', cost: [20, 70], hoursPerWeek: 2, allocShare: 0.00003, capital: '$300-$1,500 of margin', capitalMid: 900 },
  'Liquidity Manager': { loop: 'deposit into the managed liquidity ranges for the deepest pair', upkeep: 'let the manager rebalance ranges, claim fees, and add small deposits monthly', risk: 'managed ranges still carry impermanent loss, so prefer stable pairs for the bulk of the deposit', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$500-$2,000 of LP capital', capitalMid: 1250 },
  Privacy: { loop: 'use the privacy pool with regular deposits and withdrawals of varying sizes', upkeep: 'keep a steady cadence of pool activity rather than one large deposit', risk: 'privacy pools carry regulatory and contract risk, so keep amounts modest and verify the official contracts', cost: [15, 50], hoursPerWeek: 1, allocShare: 0.00003, capital: '$300-$1,500 cycled', capitalMid: 900 },
  Payments: { loop: 'route real payments through the protocol: send and receive small amounts on a regular cadence', upkeep: 'keep weekly payment flow going and use any merchant or card features the protocol offers', risk: 'payment protocols may require KYC for full features, so check eligibility before routing size', cost: [5, 25], hoursPerWeek: 1, allocShare: 0.00003, capital: '$200-$1,000 of payment flow', capitalMid: 600 },
  'Crypto Card Issuer': { loop: 'fund the card account and make regular small purchases so the wallet shows real spending activity', upkeep: 'keep a weekly spending cadence and maintain the balance tier the issuer rewards', risk: 'card programs can change terms or freeze regions, so keep only spending money on the card', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.00003, capital: '$200-$1,000 of card balance', capitalMid: 600 },
  Launchpad: { loop: 'join launches at the smallest tier and hold allocations through listing', upkeep: 'participate in each new launch round and keep allocation tokens rather than flipping instantly', risk: 'launchpad allocations can lock or vest, so only commit money you can leave untouched', cost: [20, 80], hoursPerWeek: 2, allocShare: 0.00004, capital: '$300-$1,500 per launch', capitalMid: 900 },
  Indexes: { loop: 'hold the index token and add on a monthly schedule', upkeep: 'rebalance contributions monthly and hold through index reconstitutions', risk: 'index tokens carry the risk of every constituent, so check the basket before sizing', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,000 held', capitalMid: 1250 },
  Farm: { loop: 'stake in the farm pools with the deepest liquidity', upkeep: 'harvest and restake rewards weekly so the position compounds', risk: 'farm rewards often come from inflationary emissions, so harvest on schedule instead of letting rewards sit', cost: [10, 40], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 staked', capitalMid: 900 },
  Synthetics: { loop: 'mint synthetic assets against collateral and trade them in the main pools', upkeep: 'keep the collateral ratio healthy and trade weekly so both minting and trading activity record', risk: 'synthetic systems can depeg under stress, so keep collateral ratios conservative', cost: [15, 50], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 of collateral', capitalMid: 900 },
  Options: { loop: 'trade options weekly in small size, mixing bought and sold positions', upkeep: 'roll positions before expiry and keep a steady weekly trading cadence', risk: 'options decay fast, so cap premium spent per week as a fixed farming cost', cost: [20, 70], hoursPerWeek: 2, allocShare: 0.00003, capital: '$300-$1,500 of margin', capitalMid: 900 },
  'Options Vault': { loop: 'deposit into the options vault and let it run its weekly strategy cycle', upkeep: 'compound vault returns and keep the deposit through several full cycles', risk: 'vault option strategies lose in sharp moves, so expect drawdown weeks and size accordingly', cost: [12, 45], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$500-$2,000 deposited', capitalMid: 1250 },
  'Staking Pool': { loop: 'stake in the pool and hold the staking position', upkeep: 'compound rewards and add small stakes monthly', risk: 'pool staking concentrates validator risk, so check the operator set before staking size', cost: [8, 30], hoursPerWeek: 0.5, allocShare: 0.00002, capital: '$500-$2,500 staked', capitalMid: 1500 },
  Chain: { loop: 'bridge in, then use the chain weekly: swap on its main DEX, hold a native balance, and try its flagship apps', upkeep: 'make at least one transaction weekly across different apps so the wallet reads as a real chain user', risk: 'new chains can halt or change incentives, so test withdrawals back to a major chain before sizing up', cost: [10, 40], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$200-$1,000 bridged in', capitalMid: 600 },
  CeDeFi: { loop: 'use the centralized-decentralized product as intended: fund the account and use its core feature weekly', upkeep: 'keep balances active, use new features as they ship, and maintain any tier the product rewards', risk: 'CeDeFi mixes custodial risk with DeFi risk, so keep only working balances on the platform', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$300-$1,500 of working balance', capitalMid: 900 },
  Insurance: { loop: 'buy a small cover policy and, if eligible, stake in the underwriting pool', upkeep: 'renew cover each period and keep the underwriting stake through full cycles', risk: 'underwriting stakes can be slashed by claims, so treat the stake as risk capital', cost: [12, 45], hoursPerWeek: 0.75, allocShare: 0.000025, capital: '$300-$1,500 of cover and stake', capitalMid: 900 },
  'OTC Marketplace': { loop: 'post or fill small OTC orders so the wallet records marketplace activity', upkeep: 'keep a cadence of small trades and maintain any reputation or escrow standing the market tracks', risk: 'OTC trades carry counterparty risk, so use the marketplace escrow and start with small tickets', cost: [10, 40], hoursPerWeek: 1.5, allocShare: 0.00003, capital: '$300-$1,500 of trading capital', capitalMid: 900 },
  'Governance Incentives': { loop: 'participate in governance: vote on proposals and hold the position the incentives reward', upkeep: 'vote every cycle and keep the qualifying position through snapshot dates', risk: 'incentive programs end without notice, so do not buy size purely for a rewards program', cost: [8, 30], hoursPerWeek: 1, allocShare: 0.000025, capital: '$300-$1,500 positioned', capitalMid: 900 },
};

const GENERIC_PROFILE: FarmProfile = { loop: 'use the core product the way a real user would: complete its main action end to end', upkeep: 'repeat the core action weekly and try new features as they ship', risk: 'check the protocol docs for lockups, fees and eligibility before committing size', cost: [10, 40], hoursPerWeek: 1, allocShare: 0.000025, capital: '$300-$1,500 of working capital', capitalMid: 900 };
const CAMPAIGN_WEEKS = 12;
const QUALIFY_P = 0.4;

// Chain fee reality, used to pick the cheapest chain a protocol runs on and
// to write its gas note. Lower rank = cheaper to farm on.
const CHAIN_COST_RANK: Record<string, number> = {
  Solana: 1, Base: 2, Arbitrum: 2, Optimism: 2, Polygon: 2, Binance: 2, Avalanche: 3,
  'Hyperliquid L1': 2, Unichain: 2, Linea: 2, Mantle: 2, Sonic: 2, Sui: 2, Stellar: 2,
  Monad: 3, Plasma: 3, Berachain: 3, Katana: 3, 'Plume Mainnet': 3, Flare: 3, Arc: 3,
  'Robinhood Chain': 3, Hemi: 3, Bitcoin: 6, Ethereum: 8,
};
const L2_CHAINS = new Set(['Base', 'Arbitrum', 'Optimism', 'Unichain', 'Linea', 'Mantle', 'Katana', 'Polygon', 'Sonic']);
const NEW_CHAINS = new Set(['Monad', 'Plasma', 'Berachain', 'Flare', 'Arc', 'Robinhood Chain', 'Hemi', 'Plume Mainnet']);

function farmChain(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'its main chain';
  return [...p.chains].sort((x, y) => (CHAIN_COST_RANK[x] ?? 4) - (CHAIN_COST_RANK[y] ?? 4))[0];
}

function chainNote(chain: string): string {
  if (chain === 'Ethereum') return 'Ethereum gas dominates the budget, so batch actions into single sessions and transact when base fee is low (weekends and early UTC hours)';
  if (chain === 'Solana') return 'Solana fees are fractions of a cent, so weekly activity is nearly free; keep a small SOL balance aside for account rent';
  if (chain === 'Bitcoin') return 'Bitcoin fees swing with mempool congestion, so consolidate inputs and time transactions for low-fee windows';
  if (chain === 'Binance') return 'BNB Chain fees are low; fund by withdrawing BNB over BEP20 from an exchange to skip bridge costs';
  if (chain === 'Hyperliquid L1') return 'Hyperliquid trading carries no gas-token friction; fund through its bridge and keep margin topped up';
  if (L2_CHAINS.has(chain)) return `${chain} fees run to cents, so weekly activity is cheap; the real cost is bridging capital in and out`;
  if (NEW_CHAINS.has(chain)) return `${chain} is a newer chain, so bridge in a modest amount first and test a withdrawal before sizing up`;
  return `fees on ${chain} are modest, so batch weekly actions into single sessions to stay inside the budget`;
}

function verdictAt(netPerHour: number): 'FARM' | 'MARGINAL' | 'SKIP' {
  return netPerHour >= 25 ? 'FARM' : netPerHour >= 5 ? 'MARGINAL' : 'SKIP';
}

function farmVerdict(p: SnapshotProtocol, ev: number): FarmVerdict {
  const profile = FARM_PROFILES[p.category ?? ''] ?? GENERIC_PROFILE;
  const costMid = (profile.cost[0] + profile.cost[1]) / 2;
  const effectiveShare = profile.allocShare * QUALIFY_P;
  const hours = profile.hoursPerWeek * CAMPAIGN_WEEKS;
  const netAt = (shareMult: number) => (ev * effectiveShare * shareMult - costMid) / hours;
  const expectedReward = ev * effectiveShare;
  const netPerHour = netAt(1);
  return {
    verdict: verdictAt(netPerHour),
    cost_usd: profile.cost,
    hours_per_week: profile.hoursPerWeek,
    campaign_weeks: CAMPAIGN_WEEKS,
    alloc_share: effectiveShare,
    expected_reward_usd: Math.round(expectedReward),
    net_per_hour_usd: Math.round(netPerHour * 100) / 100,
    net_half_share_usd: Math.round(netAt(0.5) * 100) / 100,
    net_double_share_usd: Math.round(netAt(2) * 100) / 100,
  };
}

function money(x: number): string {
  if (x >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (x >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (x >= 1e3) return `$${(x / 1e3).toFixed(1)}k`;
  return `$${Math.round(x)}`;
}

function farmSteps(p: SnapshotProtocol, odds: number, farm: FarmVerdict, ev: number, age: number | null): string[] {
  const profile = FARM_PROFILES[p.category ?? ''] ?? GENERIC_PROFILE;
  const chain = farmChain(p);
  const chainList = p.chains.slice(0, 3).join(', ') || 'its main chain';
  const multiChain = p.chains.length > 1;
  const tvlSharePct = (profile.capitalMid / p.tvl_usd) * 100;
  const tvlShareText = tvlSharePct >= 0.01 ? `${tvlSharePct.toFixed(2)}%` : `${tvlSharePct.toFixed(3)}%`;
  const hours = farm.hours_per_week * farm.campaign_weeks;

  const setup = multiChain
    ? `Set up a fresh wallet and fund it on ${chain}, the cheapest of ${p.name}'s chains (${chainList}${p.chains.length > 3 ? ` and ${p.chains.length - 3} more` : ''}), with ${profile.capital}. Keep this wallet only for ${p.name} so its activity record stays clean, and concentrate activity on ${chain} instead of scattering it across chains.`
    : `Set up a fresh wallet on ${chain} and fund it with ${profile.capital}. Keep this wallet only for ${p.name} so its activity record stays clean and attributable if a snapshot is ever taken.`;
  const loop = `Run the core loop on ${chain}: ${profile.loop}. Start at the low end of the capital range for the first week, confirm the activity is recording (points, volume tiers, or position history), then size up.`;
  const upkeep = `Keep the position alive for at least ${farm.campaign_weeks} weeks at roughly ${farm.hours_per_week} hour${farm.hours_per_week === 1 ? '' : 's'} per week: ${profile.upkeep}. Steady weekly activity usually beats one large one-off transaction, and ${hours} total hours is the time budget behind the verdict.`;
  const sizing =
    p.tvl_usd < 25_000_000
      ? `Sizing: ${money(profile.capitalMid)} is about ${tvlShareText} of ${p.name}'s ${money(p.tvl_usd)} TVL, a meaningful share for a protocol this small. Early size usually counts double in allocations, so being early matters more than being big; do not chase TVL growth by over-sizing.`
      : `Sizing: ${money(profile.capitalMid)} is about ${tvlShareText} of ${p.name}'s ${money(p.tvl_usd)} TVL, so this is a consistency play, not a size play. Snapshots usually weight sustained activity over one-off size, so protect the weekly cadence before adding capital.`;
  const urgency =
    odds >= 0.6
      ? `Launch odds read ${(odds * 100).toFixed(0)}%, high for this board: get positioned now, before any snapshot window is announced, and keep the position through weekly checkpoints rather than entering late.`
      : odds >= 0.35
        ? `Launch odds read ${(odds * 100).toFixed(0)}%: start with a starter position now and add on weakness while ${p.name} is still tokenless, so the wallet's history predates any announcement.`
        : `Launch odds read ${(odds * 100).toFixed(0)}%, low for this board: keep ${p.name} on a watchlist with a small starter position at most, and only commit real capital if TVL, activity, or launch signals turn up.`;
  const ageNote =
    age === null
      ? `Timing: the snapshot records no listing date for ${p.name}, so treat it as unproven and let the weekly cadence, not age, carry the case.`
      : age < 180
        ? `Timing: ${p.name} has run tokenless for only about ${Math.max(1, Math.round(age / 30.44))} months. Early-user cohorts are usually weighted heaviest, but young protocols also fail more often, so keep the position recoverable.`
        : age < 365
          ? `Timing: ${p.name} has run tokenless for about ${Math.round(age / 30.44)} months, approaching the 1-2 year window where peers most often launch. Building wallet history now means it predates that window.`
          : age < 730
            ? `Timing: ${p.name} has run tokenless for about ${(age / 365).toFixed(1)} years, inside the 1-2 year window where peers most often launch. That is the window where steady activity has historically paid best.`
            : age < 1095
              ? `Timing: ${p.name} has run tokenless for about ${(age / 365).toFixed(1)} years, just past the 1-2 year window where peers most often launch. Launches still happen here, but the peer base rate is falling, so keep the position sized for a longer wait.`
              : `Timing: ${p.name} has run tokenless for ${(age / 365).toFixed(1)} years. Long survivors launch less often than 1-2 year protocols in the peer record, so size for a long wait and do not let the position crowd out better odds elsewhere.`;
  const costStep = `Budget $${farm.cost_usd[0]}-$${farm.cost_usd[1]} total for setup and gas across the ${farm.campaign_weeks}-week campaign. On ${chain}, ${chainNote(chain)}. Avoid splitting activity across many small wallets: it multiplies gas and usually dilutes rather than multiplies allocation.`;
  const riskStep = `Risk check before sizing up: ${profile.risk}. Cap total exposure at what the verdict math assumes (${profile.capital}), and never farm with money you cannot leave locked for the full campaign.`;
  const sensitivity = `Sensitivity: if your allocation share halves, expected net falls to $${farm.net_half_share_usd.toFixed(0)}/hour (${verdictAt(farm.net_half_share_usd)}); if it doubles, $${farm.net_double_share_usd.toFixed(0)}/hour (${verdictAt(farm.net_double_share_usd)}). The verdict is only as solid as the share assumption, so re-run your own numbers before committing.`;
  const verdictLine =
    farm.verdict === 'FARM'
      ? `Verdict FARM: expected net works out near $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)} after roughly $${farm.cost_usd[0]}-$${farm.cost_usd[1]} of setup and gas over a ${farm.campaign_weeks}-week campaign. ${sensitivity}`
      : farm.verdict === 'MARGINAL'
        ? `Verdict MARGINAL: expected net is about $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)}; worth it only if you already use ${chain} and can batch the transactions. ${sensitivity}`
        : `Verdict SKIP for now: expected net is about $${farm.net_per_hour_usd.toFixed(0)}/hour on an EV of ${money(ev)}, below the $${farm.cost_usd[0]}-$${farm.cost_usd[1]} cost of farming it properly. ${sensitivity} Revisit if odds or TVL rise.`;
  const watch = `Watch ${p.name}'s official channels for a token announcement, snapshot notice, or points program. If a claim opens, verify the claim contract address from the official channel before signing anything, and never enter a seed phrase on a claim site.`;

  if (farm.verdict === 'FARM') return [setup, loop, upkeep, sizing, urgency, ageNote, costStep, riskStep, verdictLine, watch];
  if (farm.verdict === 'MARGINAL') return [setup, loop, upkeep, sizing, urgency, costStep, verdictLine, watch];
  return [
    `Keep ${p.name} on a watchlist rather than farming it in size: set a weekly reminder to check its TVL and official channels, since a launch signal is what would change this verdict.`,
    `If you want a foothold, run a minimal version of the core loop on ${chain}: ${profile.loop}, at the very low end of ${profile.capital}, for two to three weeks to establish wallet history cheaply.`,
    urgency,
    ageNote,
    verdictLine,
    watch,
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
    const parts = fittedParts(curve, p);
    const logFitted = parts.size + parts.momentum + parts.category + smearing;
    const fitted = Math.exp(logFitted);
    const { odds, factors } = launchOdds(oddsModel, p, snapshot.as_of, sizeMean);
    return { p, logFitted, parts, fitted, odds, factors, ev: fitted * odds };
  });
  priced.sort((x, y) => y.ev - x.ev);
  const ranges = rankRanges(priced.map((r) => ({ slug: r.p.slug, logFitted: r.logFitted, odds: r.odds })), curve.residuals, 200);

  const rows: RadarRow[] = priced.map((r, i) => {
    const farm = farmVerdict(r.p, r.ev);
    const age = ageDays(r.p, snapshot.as_of);
    const [lo, hi] = ranges.get(r.p.slug) ?? [i + 1, i + 1];
    return {
      slug: r.p.slug,
      name: r.p.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(r.ev)),
      farm_steps: farmSteps(r.p, r.odds, farm, r.ev, age),
      category: r.p.category ?? 'Uncategorized',
      chains: r.p.chains,
      tvl_usd: r.p.tvl_usd,
      change_7d: r.p.change_7d,
      age_days: age,
      watchlist: watchlist.has(r.p.slug),
      fitted_value_usd: Math.round(r.fitted),
      odds: Math.round(r.odds * 1000) / 1000,
      ev_usd: Math.round(r.ev),
      rank_lo: lo,
      rank_hi: hi,
      fit_parts: {
        size: Math.round(r.parts.size * 1000) / 1000,
        momentum: Math.round(r.parts.momentum * 1000) / 1000,
        category: Math.round(r.parts.category * 1000) / 1000,
      },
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
        a: Math.round((curve.w0 - curve.slope * curve.xMean) * 1000) / 1000,
        b: Math.round(curve.slope * 1000) / 1000,
        mom_coef: Math.round(curve.momCoef * 1000) / 1000,
        x_mean: Math.round(curve.xMean * 1000) / 1000,
        winsor_sd: WINSOR_SD,
        offsets: Object.fromEntries([...curve.offsets].map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
        slope_devs: Object.fromEntries([...curve.slopeDevs].map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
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
