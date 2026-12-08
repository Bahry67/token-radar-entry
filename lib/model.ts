// Token launch radar model (token-radar-01 entry, Node 22 standard library only).
//
// The board ranks protocols that record NO token yet by an implied launch value derived
// only from the sealed snapshot's own figures:
//
//   implied_value_usd = TVL x category_multiple x momentum_factor x age_factor x breadth_factor
//
// - category_multiple: how much fully-diluted value a dollar of TVL tends to support in
//   that category, because fee capture differs (perps and DEX flow monetizes TVL harder
//   than passive yield). The table below is the model's main judgement call and is shown
//   on the dashboard's methodology panel.
// - momentum_factor: 1 + 0.5 * clamp(change_7d, -40, +60) / 100, so a protocol growing
//   20% in a week is priced 10% richer than its TVL alone suggests; unreported growth
//   counts as neutral (1.0) and is flagged in the detail view.
// - age_factor: 0.85 + 0.30 * (1 - exp(-age_days / 365)). A protocol that has run a
//   year with no token carries more launch pressure (and a longer track record to price)
//   than one listed last month, but the effect saturates instead of growing forever.
// - breadth_factor: 1 + 0.02 per extra chain (capped at +20%). Multi-chain presence is
//   snapshot-visible distribution: more places a future token can be used and farmed.
//
// Eligibility: a protocol is ranked only when its snapshot record shows no token
// (mcap, gecko_id and symbol all null), it is not a CEX, and its name is not a versioned
// pool of an already-tokenized product. Protocols whose token already trades are set
// aside and counted, never ranked: the radar is for launches still to come.
//
// Board composition: every watchlist slug (the house floor) plus the highest-TVL
// eligible protocols below the floor, 200 rows in all, ranked by implied value.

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
  source?: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  multiple: number;
  momentum_factor: number;
  age_factor: number;
  breadth_factor: number;
  watchlist: boolean;
  token_status: 'pre-token';
}

export interface RadarMeta {
  as_of: string;
  floor_usd: number;
  protocols_total: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  multiples: Record<string, number>;
}

export const BOARD_ROWS = 200;
const DAY_MS = 86_400_000;

/** FDV supported per dollar of TVL, by category. Trading-fee categories price richer. */
export const CATEGORY_MULTIPLES: Record<string, number> = {
  Derivatives: 1.8,
  'Prediction Market': 2.0,
  Options: 1.7,
  Dexs: 1.6,
  Gaming: 1.6,
  Launchpad: 1.8,
  'Basis Trading': 1.5,
  'Risk Curators': 1.4,
  Payments: 1.4,
  RWA: 1.3,
  'Onchain Capital Allocator': 1.3,
  Lending: 1.2,
  'Liquidity Manager': 1.2,
  'NFT Marketplace': 1.2,
  Yield: 1.1,
  'Yield Aggregator': 1.1,
  CDP: 1.0,
  'Leveraged Farming': 1.0,
  Insurance: 0.9,
  Bridge: 0.9,
  'Canonical Bridge': 0.8,
  'Cross Chain Bridge': 0.9,
  'Liquid Staking': 0.7,
  'Liquid Restaking': 0.7,
  'Restaked BTC': 0.7,
  'Staking Pool': 0.8,
  Chain: 1.5,
};
const DEFAULT_MULTIPLE = 1.0;

const VERSIONED_NAME = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
// Categories the house watchlist rule treats as products of a token that already
// trades (bridged, wrapped or staked forms), plus exchanges themselves.
const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
// A wrapped-asset ticker (WBTC) or a stablecoin ticker (USDT0) is a product name,
// not a protocol that might launch a token of its own.
const WRAPPED_TICKER = /^W[A-Z0-9]{2,}$/;
const STABLE_TICKER = /^(USDT|USDC|TUSD|FDUSD|PYUSD|USDP|GUSD)/i;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols/watchlist arrays');
  }
  return raw;
}

/** No token on record: the snapshot shows no market cap, no CoinGecko id, no symbol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Rankable: records no token and is not a wrapped/staked/bridged product or an exchange. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name) || WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/**
 * Secondary fill, used only when the clean pool cannot reach 200 rows: a tokenless
 * bridge or staking protocol whose name is a protocol's name, never a wrapped-asset
 * ticker, a stablecoin ticker, or an exchange's product.
 */
export function isSecondaryFill(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category === null || !PRODUCT_CATEGORIES.has(p.category) || p.category === 'CEX') return false;
  if (VERSIONED_NAME.test(p.name) || WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name) || WRAPPED_TICKER.test(p.name) || STABLE_TICKER.test(p.name)) return false;
  return true;
}

function ageDays(p: SnapshotProtocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const listed = Date.parse(`${p.listed_at}T00:00:00Z`);
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(listed) || Number.isNaN(asOfMs)) return null;
  return Math.max(0, Math.floor((asOfMs - listed) / DAY_MS));
}

export interface Valuation {
  implied: number;
  multiple: number;
  momentum: number;
  ageFactor: number;
  breadth: number;
  age: number | null;
}

export function valueProtocol(p: SnapshotProtocol, asOf: string): Valuation {
  const multiple = CATEGORY_MULTIPLES[p.category ?? ''] ?? DEFAULT_MULTIPLE;
  const growth = p.change_7d === null ? 0 : Math.min(60, Math.max(-40, p.change_7d));
  const momentum = 1 + (growth / 100) * 0.5;
  const age = ageDays(p, asOf);
  const ageFactor = age === null ? 1 : 0.85 + 0.3 * (1 - Math.exp(-age / 365));
  const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * ageFactor * breadth));
  return { implied, multiple, momentum, ageFactor, breadth, age };
}

// ---------------------------------------------------------------- farm plans
// Each plan is built from the protocol's category, its actual chains and its TVL
// tier, and states a realistic cost and time budget per step. Steps describe what
// farmers typically do to be visible to a future distribution; they promise nothing.

function chainList(p: SnapshotProtocol): string {
  const chains = p.chains.length > 0 ? p.chains : ['its main chain'];
  return chains.slice(0, 3).join(', ');
}

function mainChain(p: SnapshotProtocol): string {
  return p.chains[0] ?? 'its main chain';
}

function sizeHint(p: SnapshotProtocol): string {
  if (p.tvl_usd >= 500_000_000) return 'a position of $1,000 or more stands out less here, so consistency matters more than size';
  if (p.tvl_usd >= 100_000_000) return 'a few hundred dollars kept in place week after week usually registers';
  return 'even a $50-$200 position can be visible at this size if it stays put';
}

const CATEGORY_PLANS: Record<string, (p: SnapshotProtocol) => string[]> = {
  Dexs: (p) => [
    `Swap through ${p.name} on ${mainChain(p)} instead of an aggregator default: a few genuine swaps a week, $100-$500 each, costs only gas plus the pool fee and takes minutes.`,
    `Provide liquidity to one of its busier pairs on ${chainList(p)} and leave the LP position in through weekly snapshots; budget $200+ and expect impermanent-loss risk while it sits.`,
    `Use its newer features (limit orders, concentrated ranges, new pools) in the first weeks they ship; early-feature usage is cheap (gas only) and often weighted later.`,
    `Keep the same wallet active across ${chainList(p)} rather than splitting flow across fresh addresses; one consistent history reads better than bursts.`,
  ],
  Lending: (p) => [
    `Supply a core asset (ETH or a stablecoin) to ${p.name} on ${mainChain(p)} and keep it supplied for at least 4-8 weeks; $200+ supplied costs gas to enter and exit, minutes of work.`,
    `Borrow a small amount against the supply and repay it in full at least once, so the wallet shows both sides of the market; keep the health factor comfortably high.`,
    `If it runs points or seasons, check the dashboard weekly and top up before snapshot dates rather than depositing once and forgetting it.`,
    `Repeat the supply on a second chain it supports (${chainList(p)}) if fees allow; cross-chain usage is a common eligibility signal.`,
  ],
  Derivatives: (p) => [
    `Trade perps on ${p.name} with modest size ($100-$500 notional) across several weeks; volume over time usually counts more than one large trade, and fees are the main cost.`,
    `Deposit into its liquidity or vault product on ${mainChain(p)} if it has one, and hold through at least one full weekly epoch to register as an LP.`,
    `Try its newer markets or order types when they launch; first-week usage of new features is cheap and frequently tracked.`,
    `Avoid wash-style back-and-forth trades: organic, varied trading history survives sybil filters that volume-only farming does not.`,
  ],
  Yield: (p) => [
    `Deposit into a ${p.name} vault on ${mainChain(p)} and stay through several weekly reward epochs; $100-$500 parked for a month is a typical starting footprint, cost is gas plus vault fees.`,
    `Compound or claim rewards manually at least a few times instead of auto-compounding silently; visible claim transactions show an active user.`,
    `Spread a smaller deposit to a second strategy or chain (${chainList(p)}) so the wallet is not a single-vault, single-day footprint.`,
    `Re-check the vault's points or season page weekly; vault programs often snapshot balances on fixed days.`,
  ],
  'Yield Aggregator': (p) => [
    `Route a deposit through ${p.name} into one of its headline strategies on ${mainChain(p)} and leave it for 4+ weeks; $100-$500 is a typical start, costs are gas and strategy fees.`,
    `Move between two strategies once or twice as yields change, showing active management rather than a parked test deposit.`,
    `Use its zap or auto-compound features and claim any points manually a few times so the activity is on-chain and attributable.`,
    `Follow its season or campaign calendar and be deposited before announced snapshot windows, not after them.`,
  ],
  CDP: (p) => [
    `Open a small vault on ${p.name} (${mainChain(p)}), mint its stablecoin against collateral, and keep the position open for weeks; $200+ of collateral keeps liquidation risk low.`,
    `Use the minted stablecoin somewhere real: swap it, lend it, or provide liquidity with it, so the wallet shows downstream usage.`,
    `Repay part of the debt and redraw once, demonstrating a lived-in position rather than a one-transaction test.`,
    `Watch its governance forum; CDP protocols often reward early minters who also show up in risk-parameter discussions.`,
  ],
  RWA: (p) => [
    `Buy or mint a small position in ${p.name}'s tokenized asset on ${mainChain(p)} if your jurisdiction allows; RWA programs usually require KYC, which takes 10-30 minutes once.`,
    `Hold the position through at least one yield distribution cycle so the wallet is recorded as a holder, not a same-day flipper.`,
    `Complete its onboarding quests or investor verification tiers; gated programs weight verified accounts over anonymous wallets.`,
    `Keep a modest balance rather than the minimum: RWA airdrop snapshots often tier by holding size and duration.`,
  ],
  'Risk Curators': (p) => [
    `Deposit into a ${p.name}-curated vault on ${mainChain(p)} and stay through multiple weekly epochs; $200+ held for a month is a reasonable footprint, cost is gas plus curator fees.`,
    `Compare its vaults and move part of the deposit to a second curated market, showing you use the curator, not just one pool.`,
    `Read its risk reports and join its community calls; curator tokens tend to reward depositors who also engage with governance.`,
    `Be deposited before its announced snapshot or season dates; curator programs usually snapshot vault shares directly.`,
  ],
  'Onchain Capital Allocator': (p) => [
    `Allocate capital through ${p.name} on ${mainChain(p)} into one of its strategies and hold for at least a month; $200+ gives the allocation time to register.`,
    `Use a second strategy or rebalance once, so the wallet shows ongoing allocation activity rather than a single deposit.`,
    `Claim any rewards manually a few times and keep the proceeds in the same wallet for a clean, attributable history.`,
    `Follow its allocation updates and governance posts; allocator points often reward depositors present across several epochs.`,
  ],
  'Liquidity Manager': (p) => [
    `Deposit into a ${p.name}-managed liquidity position on ${mainChain(p)} and let it run through several rebalances; $200+ for 4+ weeks is a typical start.`,
    `Try a second range or pair so the wallet shows more than one managed position over time.`,
    `Claim fees or rewards manually at least twice; visible claims separate active LPs from set-and-forget test deposits.`,
    `Stay in through volatile weeks if you can: managed-liquidity programs often snapshot during stress, when tourists have left.`,
  ],
  'Basis Trading': (p) => [
    `Deposit into ${p.name}'s basis or delta-neutral vault on ${mainChain(p)} and hold through a full funding cycle; $200+ for a month is a sensible footprint.`,
    `Add a second deposit after a yield payout rather than withdrawing at the first distribution; duration is the signal here.`,
    `Use its spot or hedge features if offered, so the wallet shows the full product, not only the vault door.`,
    `Track its epoch calendar and be inside before snapshot dates; basis vaults usually snapshot shares per epoch.`,
  ],
  'Leveraged Farming': (p) => [
    `Open a modest leveraged farm position on ${p.name} (${mainChain(p)}) with conservative leverage; $100-$300 of equity, and watch liquidation distance weekly.`,
    `Harvest rewards manually a few times and either compound or hold them in-wallet; visible harvests mark an active farmer.`,
    `Close and reopen a position once so the history shows a full lifecycle, not an abandoned open position.`,
    `Avoid max leverage for points: a liquidation wipes the position and usually the eligibility with it.`,
  ],
  Bridge: (p) => [
    `Bridge a meaningful amount ($100+) through ${p.name} between the chains it connects (${chainList(p)}), in both directions at least once; cost is bridge fees plus gas, minutes per trip.`,
    `Bridge on different days across a month rather than five trips in one hour; spread-out usage looks organic and survives filters.`,
    `Use its fastest route or new chain support when it ships; early-route volume is cheap to create and often counted.`,
    `Keep the bridged funds active on the destination chain (a swap or deposit) instead of bridging straight back.`,
  ],
  'Canonical Bridge': (p) => [
    `Bridge funds through ${p.name} to ${mainChain(p)} and actually use them there (swap, lend, or LP); $100+ per trip, a few trips across different weeks.`,
    `Withdraw back to the origin chain once so the wallet shows the full round trip the bridge exists for.`,
    `Be an early user of any new route or fast-withdrawal feature it ships; canonical bridges often reward route pioneers.`,
    `Hold a small balance on the destination chain between trips instead of emptying the wallet after each bridge.`,
  ],
  'Cross Chain Bridge': (p) => [
    `Move $100+ through ${p.name} across at least two different routes (${chainList(p)}); varied routes show a real bridge user, fees are the main cost.`,
    `Repeat on separate days over a month and keep funds working on the far side for a while before returning them.`,
    `Try its messaging or intent features beyond plain transfers if it offers them; feature breadth is a common scoring input.`,
    `Avoid round-tripping the same amount within minutes; that pattern reads as farming noise to most filters.`,
  ],
  'Liquid Staking': (p) => [
    `Stake through ${p.name} on ${mainChain(p)} and hold the liquid staking token for at least a month; $100+ staked, cost is gas, rewards accrue automatically.`,
    `Use the staking token in one DeFi venue (lending collateral or an LP pair) so the wallet shows the token working, not just sitting.`,
    `Stake again after a reward epoch instead of withdrawing at the first payout; duration is the dominant signal.`,
    `If it runs a points program, check weekly whether holding in DeFi venues still earns; rules change between seasons.`,
  ],
  'Liquid Restaking': (p) => [
    `Restake through ${p.name} on ${mainChain(p)} and keep the position through several weekly epochs; $100+ and patience matter more than size here.`,
    `Allocate to an operator or AVS if the protocol lets depositors choose; directed restaking usually scores above passive deposits.`,
    `Hold the restaking token in one DeFi venue briefly so the wallet shows ecosystem usage beyond the mint.`,
    `Watch for snapshot announcements and be restaked before them; restaking programs snapshot balances directly.`,
  ],
  'Staking Pool': (p) => [
    `Stake in a ${p.name} pool on ${mainChain(p)} and stay through multiple reward epochs; $100+ held for a month is a typical footprint.`,
    `Claim rewards manually a few times rather than letting them auto-compound invisibly.`,
    `Add a second stake after the first epoch pays out; repeat staking reads as commitment, not tourism.`,
    `If pools are tiered, prefer the longer lockup tier when the extra lock is days, not months; tiers often map to eligibility.`,
  ],
  'Restaked BTC': (p) => [
    `Deposit BTC (or a wrapped form it accepts) into ${p.name} on ${mainChain(p)} and hold through several epochs; even 0.001 BTC held consistently can register.`,
    `Direct the restaked BTC to an operator or service if the protocol offers a choice; directed stake usually scores higher.`,
    `Claim or compound rewards manually at least twice so the wallet shows active participation.`,
    `Be deposited before announced snapshot dates; BTC restaking programs snapshot balances per epoch.`,
  ],
  Chain: (p) => [
    `Bridge funds to ${p.name} and transact weekly: swaps, mints, and contract calls across different dApps; $50-$200 of activity budget covers months of gas.`,
    `Deploy or interact with a contract directly (a swap on its main DEX, a name registration) so the wallet is not only a transfer address.`,
    `Hold a small native balance and use its testnet or new features when they launch; chain airdrops reward early, sustained wallets.`,
    `Spread activity across weeks and months; chains snapshot activity windows, and one busy day rarely qualifies.`,
  ],
  'Prediction Market': (p) => [
    `Place small real bets on ${p.name} across several markets and weeks; $10-$50 per market builds a genuine track record, fees are minimal.`,
    `Provide liquidity to a market if it allows it, and hold through resolution rather than flipping out early.`,
    `Bet on markets you actually follow and let positions settle; settled, varied history beats volume churn.`,
    `Join its community and leaderboards; prediction platforms often reward visible, consistent traders.`,
  ],
  Options: (p) => [
    `Trade a few small options positions on ${p.name} (${mainChain(p)}) across different expiries; $50-$200 of premium builds a real usage history.`,
    `Provide liquidity to its options vaults if offered and hold through at least one expiry cycle.`,
    `Exercise or settle a position at expiry instead of only opening trades; completed lifecycles show a real user.`,
    `Return across several weeks; options protocols snapshot active traders by epoch, not by one busy day.`,
  ],
  Insurance: (p) => [
    `Buy a small cover policy on ${p.name} for a protocol you actually use; cover costs a few percent of the covered amount and takes minutes.`,
    `Stake into its underwriting or risk pool if offered, and hold through a full cover period.`,
    `Renew a policy once so the wallet shows repeat custom, not a single test purchase.`,
    `Vote or comment in its claims/governance process if tokenless participation is open; insurers reward engaged underwriters.`,
  ],
  Payments: (p) => [
    `Send real payments through ${p.name} on ${mainChain(p)}: pay a friend, a merchant, or your own second wallet weekly; small amounts are fine, consistency is the signal.`,
    `Use its merchant, invoicing, or card features if it has them; feature breadth usually outweighs raw volume.`,
    `Keep a working balance in the app instead of cashing out after every transaction.`,
    `Invite one real counterparty and transact with them; payment networks reward wallets that bring other wallets.`,
  ],
  Gaming: (p) => [
    `Play ${p.name} on ${mainChain(p)} in real sessions across several weeks; chain games snapshot playtime and in-game milestones, not just wallet connects.`,
    `Mint or buy one in-game asset and actually use it in gameplay rather than listing it the same day.`,
    `Complete seasonal quests and keep the same wallet across seasons; streaks are the usual eligibility input.`,
    `Join its Discord or guild and show up for events; game airdrops often include a community-activity component.`,
  ],
  Launchpad: (p) => [
    `Register for and join a ${p.name} sale or allocation round on ${mainChain(p)}; even a small allocation kept after listing shows a real participant.`,
    `Hold any allocation through the first weeks after listing instead of selling in the first hour.`,
    `Stake or lock in its tiers if it has them, at the lowest tier that counts; tier systems usually gate eligibility.`,
    `Enter more than one launch over a couple of months; repeat participants are the launchpad's core audience.`,
  ],
  'NFT Marketplace': (p) => [
    `Buy and sell a few real NFTs on ${p.name} (${mainChain(p)}) across different weeks; $20-$100 of genuine trading beats wash volume.`,
    `List an NFT for sale and leave the listing live; sellers are usually scored separately from buyers.`,
    `Use its newer features (bids, collections offers, creator tools) when they ship.`,
    `Avoid self-trades between your own wallets; marketplace filters remove wash volume and can flag the wallet.`,
  ],
};

function genericPlan(p: SnapshotProtocol): string[] {
  return [
    `Use ${p.name}'s core product on ${mainChain(p)} weekly for at least a month: real transactions with $50-$200 of value, costing gas and a few minutes each week.`,
    `Keep a live position or balance in the protocol through weekly snapshots instead of depositing and withdrawing the same day; ${sizeHint(p)}.`,
    `Use a second feature or a second chain it supports (${chainList(p)}) so the wallet shows breadth, not a single test transaction.`,
    `Join its Discord or forum, complete official quests, and keep the same wallet throughout; consistent, attributable activity survives sybil filters.`,
  ];
}

function closingSteps(p: SnapshotProtocol): string[] {
  const age = ageDays(p, '2026-11-14');
  const seasoned = age !== null && age >= 365;
  return [
    seasoned
      ? `This protocol has run for over a year with no token on record, so be positioned before any announcement rather than chasing it after; snapshots usually predate the news.`
      : `It is still early in its tokenless run, so steady weekly activity now is cheap and compounds if a points program or snapshot arrives later.`,
    `Keep one wallet for this protocol and let its history age: distributions consistently reward wallets that look like users, not like airdrop tourists.`,
  ];
}

export function farmPlan(p: SnapshotProtocol): string[] {
  const plan = (CATEGORY_PLANS[p.category ?? ''] ?? genericPlan)(p);
  const steps = [...plan, ...closingSteps(p)];
  // Guard the gate's 20-600 character window on every step.
  return steps.map((s) => {
    const t = s.trim();
    return t.length > 600 ? `${t.slice(0, 597)}...` : t;
  });
}

// ---------------------------------------------------------------- board build

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarMeta } {
  const watchlist = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const valued = snapshot.protocols
    .filter(isRankable)
    .map((p) => ({ p, v: valueProtocol(p, snapshot.as_of) }));

  // Watchlist rows are mandatory; fill the rest with the highest-TVL eligible
  // protocols below the floor, exactly the early radar the bounty asks for.
  const mandatory = snapshot.watchlist
    .map((slug) => valued.find((x) => x.p.slug === slug))
    .filter((x): x is { p: SnapshotProtocol; v: Valuation } => x !== undefined);
  const mandatorySlugs = new Set(mandatory.map((x) => x.p.slug));
  const fillers = valued
    .filter((x) => !mandatorySlugs.has(x.p.slug))
    .sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug))
    .slice(0, Math.max(0, BOARD_ROWS - mandatory.length));

  // The clean pool can fall a few rows short of 200; top up from tokenless
  // bridge/staking protocols with real protocol names (see isSecondaryFill).
  if (mandatory.length + fillers.length < BOARD_ROWS) {
    const have = new Set([...mandatorySlugs, ...fillers.map((x) => x.p.slug)]);
    const secondary = snapshot.protocols
      .filter((p) => !have.has(p.slug) && isSecondaryFill(p))
      .map((p) => ({ p, v: valueProtocol(p, snapshot.as_of) }))
      .sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug))
      .slice(0, BOARD_ROWS - mandatory.length - fillers.length);
    fillers.push(...secondary);
  }

  const chosen = [...mandatory, ...fillers].sort(
    (a, b) => b.v.implied - a.v.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug),
  );

  const board: BoardRow[] = chosen.map((x, i) => ({
    slug: x.p.slug,
    name: x.p.name,
    rank: i + 1,
    implied_value_usd: x.v.implied,
    farm_steps: farmPlan(x.p),
    category: x.p.category,
    chains: x.p.chains,
    tvl_usd: x.p.tvl_usd,
    change_7d: x.p.change_7d,
    age_days: x.v.age,
    multiple: x.v.multiple,
    momentum_factor: round4(x.v.momentum),
    age_factor: round4(x.v.ageFactor),
    breadth_factor: round4(x.v.breadth),
    watchlist: watchlist.has(x.p.slug),
    token_status: 'pre-token',
  }));

  const liveSize = snapshot.protocols.filter((p) => !recordsNoToken(p)).length;
  const radar: RadarMeta = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    protocols_total: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: fillers.length,
    live_size: liveSize,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    multiples: CATEGORY_MULTIPLES,
  };
  void bySlug;
  return { board, radar };
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** The gate's board rules, checked locally so a bad board never ships. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const ranks = new Set<number>();
  for (const row of board) {
    if (!known.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!row.name) return `row ${row.slug} has no name`;
    if (!Number.isInteger(row.rank) || row.rank < 1) return `row ${row.slug} rank is not a positive whole number`;
    if (ranks.has(row.rank)) return `rank ${row.rank} appears twice`;
    ranks.add(row.rank);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${row.slug} implied value out of range`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} farm_steps count ${row.farm_steps.length}`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} farm step is ${len} characters`;
    }
  }
  for (let r = 1; r <= board.length; r++) if (!ranks.has(r)) return `rank ${r} is missing`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `implied value rises at rank ${byRank[i]!.rank}`;
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size === 1) return 'all implied values are equal';
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is not covered`;
  return null;
}

/** The dashboard's data file: one script assigning window.BOARD. */
export function dataScript(board: BoardRow[], radar: RadarMeta): string {
  return `window.BOARD = ${JSON.stringify({ meta: radar, rows: board })};\n`;
}
