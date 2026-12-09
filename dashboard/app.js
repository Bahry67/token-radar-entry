// Token Launch Radar dashboard logic (v2). Reads window.RADAR (written by
// main.ts into ../data.js): the ranked board plus the model metadata behind
// it. Renders summary cards, the 758-protocol ledger, the sortable and
// filterable board, and a per-protocol detail view with the full model math.
(function () {
  'use strict';
  var data = window.RADAR || { board: [], radar: { rows: [] } };
  var radar = data.radar || {};
  var rows = (radar.rows || []).slice();
  var maxEv = rows.reduce(function (m, r) { return Math.max(m, r.ev_usd); }, 1);

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(x) {
    if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (x >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(x);
  }
  function pct(x, digits) { return (x * 100).toFixed(digits == null ? 0 : digits) + '%'; }
  function ageText(days) {
    if (days == null) return 'n/a';
    if (days < 60) return days + 'd';
    if (days < 365) return Math.round(days / 30.44) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }
  function changeText(c) {
    if (c == null) return '<span class="slug">n/a</span>';
    var cls = c > 0 ? 'up' : c < 0 ? 'down' : '';
    return '<span class="' + cls + '">' + (c > 0 ? '+' : '') + c.toFixed(1) + '%</span>';
  }
  function chainsText(chains) {
    if (!chains.length) return 'n/a';
    var head = chains.slice(0, 3).join(', ');
    return esc(head) + (chains.length > 3 ? ' +' + (chains.length - 3) : '');
  }

  // --- Summary cards, ledger, methodology ---------------------------------
  function renderMeta() {
    var fit = radar.fit || {};
    var held = fit.held_out || {};
    var cards = [
      [radar.ranked_size, 'Protocols ranked'],
      [radar.total_protocols + ' / ' + radar.total_protocols, 'Snapshot accounted'],
      [radar.watchlist_size + ' / ' + radar.watchlist_size, 'Watchlist covered'],
      [money(radar.total_ev_usd || 0), 'Total expected value'],
      ['R² ' + (held.r2 != null ? held.r2.toFixed(2) : 'n/a'), 'Held-out fit (n=' + (held.n || 0) + ')'],
      [radar.farm_counts ? radar.farm_counts.FARM : 0, 'FARM verdicts'],
      [radar.as_of, 'Snapshot date'],
    ];
    el('cards').innerHTML = cards.map(function (c) {
      return '<div class="card"><b>' + esc(c[0]) + '</b><span>' + esc(c[1]) + '</span></div>';
    }).join('');

    var ledger = radar.ledger || {};
    el('ledger-total').textContent = radar.total_protocols;
    var lanes = [
      ['ranked', ledger.ranked, 'Ranked pre-token candidates'],
      ['', ledger.has_token, 'Record a trading token'],
      ['', ledger.bridges, 'Bridge products'],
      ['', ledger.cex, 'CEX listings'],
      ['', ledger.products, 'Wrapped / staked / versioned products'],
    ];
    el('lanes').innerHTML = lanes.map(function (l) {
      return '<div class="lane ' + l[0] + '"><b>' + l[1] + '</b><span>' + l[2] + '</span></div>';
    }).join('');

    var offsets = Object.keys(fit.offsets || {}).map(function (k) {
      return k + ' ' + (fit.offsets[k] > 0 ? '+' : '') + fit.offsets[k].toFixed(2) + ' (n=' + fit.offset_counts[k] + ')';
    }).join(', ');
    el('fit-text').textContent =
      'Fitted on the ' + fit.peers + ' snapshot protocols that record a market cap: log(mcap) = ' +
      fit.a.toFixed(2) + ' + ' + fit.b.toFixed(2) + ' × log(TVL)' + (offsets ? ', with shrunk category offsets (' + offsets + ')' : '') +
      '. In-sample R² ' + fit.r2.toFixed(2) + '; held out (every fifth peer by slug, curve refit without them): R² ' +
      held.r2.toFixed(2) + ', median absolute error ' + pct(held.median_ape || 0) + ' on ' + held.n + ' peers. Residual sd ' +
      fit.resid_sd.toFixed(2) + ' in logs, which is why rank ranges are wide.';
    var om = radar.odds_model || {};
    var coef = om.coefficients || {};
    el('odds-text').textContent =
      'A logistic regression over all ' + radar.total_protocols + ' protocols predicts "records a token" from tokenless age, seven-day TVL change, category token propensity, chain count and size (coefficients: age ' +
      coef.age.toFixed(2) + ', momentum ' + coef.momentum.toFixed(2) + ', category ' + coef.category.toFixed(2) + ', chains ' + coef.chains.toFixed(2) + ', size ' + coef.size.toFixed(2) +
      '). For a tokenless protocol the prediction is its launch propensity. The intercept is shifted by ' + om.intercept_shift.toFixed(2) +
      ' so mean odds across ranked protocols equal the peer base rate: ' + pct(om.base_rate || 0) + ' of protocols aged 1–2 years record a token.';
    el('buckets').innerHTML = (om.age_buckets || []).map(function (b) {
      return '<div class="bucket"><b>' + pct(b.token_rate) + '</b><span>' + esc(b.label) + ' · n=' + b.n + '</span></div>';
    }).join('');
    el('foot').textContent =
      'Snapshot ' + radar.as_of + ' (DefiLlama via make.fun). Implied value = expected value = fitted value × launch odds. ' +
      'Fitted values come from the size curve above, odds from peer records; both are model estimates, not promises. ' +
      'Rank ranges: 10–90% band over ' + radar.bootstrap_reps + ' residual-bootstrap re-rankings.';
  }

  // --- Board ---------------------------------------------------------------
  var state = { q: '', cat: '', chain: '', verdict: '', wl: false, sort: 'rank', dir: 1 };

  function fillFilters() {
    var cats = {};
    var chains = {};
    rows.forEach(function (r) {
      cats[r.category] = true;
      r.chains.forEach(function (c) { chains[c] = true; });
    });
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = c;
      el('cat').appendChild(o);
    });
    Object.keys(chains).sort().forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = c;
      el('chain').appendChild(o);
    });
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.wl && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.verdict && r.farm.verdict !== state.verdict) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      var av = key === 'net_per_hour_usd' ? a.farm.net_per_hour_usd : a[key];
      var bv = key === 'net_per_hour_usd' ? b.farm.net_per_hour_usd : b[key];
      if (av == null && bv == null) return a.rank - b.rank;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv) || a.rank - b.rank;
    });
    return out;
  }

  function rowHtml(r) {
    var badge = r.rank <= 3 ? ' r' + r.rank : '';
    var w = r.watchlist ? '<span class="chip w" title="On the house watchlist">W</span>' : '';
    var range = r.rank <= 50 ? '<span class="range" title="Bootstrap 10-90% rank range">#' + r.rank_lo + '–' + r.rank_hi + '</span>' : '';
    var bar = Math.max(2, Math.round((r.ev_usd / maxEv) * 100));
    return '<tr tabindex="0" data-slug="' + esc(r.slug) + '">' +
      '<td class="num"><span class="rankbadge' + badge + '">' + r.rank + '</span>' + range + '</td>' +
      '<td><span class="pname">' + esc(r.name) + '</span>' + w + '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category) + '</td>' +
      '<td>' + chainsText(r.chains) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + changeText(r.change_7d) + '</td>' +
      '<td class="num">' + ageText(r.age_days) + '</td>' +
      '<td class="num">' + money(r.fitted_value_usd) + '</td>' +
      '<td class="num">' + pct(r.odds) + '</td>' +
      '<td class="num"><b>' + money(r.ev_usd) + '</b><div class="evbar"><i style="width:' + bar + '%"></i></div></td>' +
      '<td class="num"><span class="chip v-' + r.farm.verdict + '">' + r.farm.verdict + '</span>' +
      '<span class="net">$' + r.farm.net_per_hour_usd.toFixed(0) + '/h net</span></td></tr>';
  }

  function render() {
    var out = visibleRows();
    el('rows').innerHTML = out.map(rowHtml).join('');
    el('empty').hidden = out.length > 0;
    el('showing').textContent = 'Showing ' + out.length + ' of ' + rows.length + ' ranked protocols, best expected value first. Click a row for its model math, farm verdict and plan. W marks the house watchlist.';
    Array.prototype.forEach.call(document.querySelectorAll('#board th.sortable'), function (th) {
      var base = th.getAttribute('data-label') || th.textContent.replace(/[▲▼]/g, '').trim();
      th.setAttribute('data-label', base);
      th.innerHTML = esc(base) + (th.getAttribute('data-sort') === state.sort ? ' <span class="arrow">' + (state.dir === 1 ? '▲' : '▼') + '</span>' : '');
    });
  }

  // --- Detail view ---------------------------------------------------------
  function factorLine(label, value) {
    var sign = value > 0 ? '+' : '';
    return '<tr><td>' + label + '</td><td class="num">' + sign + value.toFixed(2) + '</td></tr>';
  }

  function openDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var fit = radar.fit || {};
    var offset = (fit.offsets || {})[r.category];
    var smearing = fit.resid_sd ? (fit.resid_sd * fit.resid_sd) / 2 : 0;
    var logTvl = Math.log(r.tvl_usd);
    var f = r.odds_factors;
    var farm = r.farm;
    el('d-body').innerHTML =
      '<div class="d-head"><h2 id="d-title">' + esc(r.name) + '</h2>' +
      '<span class="rankbadge' + (r.rank <= 3 ? ' r' + r.rank : '') + '">#' + r.rank + '</span>' +
      (r.watchlist ? '<span class="chip w">Watchlist</span>' : '') +
      '<span class="chip v-' + farm.verdict + '">' + farm.verdict + '</span></div>' +
      '<div class="kv"><span>Category <b>' + esc(r.category) + '</b></span><span>Chains <b>' + chainsText(r.chains) + '</b></span>' +
      '<span>TVL <b>' + money(r.tvl_usd) + '</b></span><span>7d <b>' + (r.change_7d == null ? 'n/a' : r.change_7d.toFixed(1) + '%') + '</b></span>' +
      '<span>Tokenless age <b>' + ageText(r.age_days) + '</b></span><span>Rank range (10–90%) <b>#' + r.rank_lo + '–' + r.rank_hi + '</b></span></div>' +
      '<h3>Expected value — step by step</h3><div class="math"><table>' +
      '<tr><td>Size curve</td><td class="num">log(mcap) = ' + fit.a.toFixed(2) + ' + ' + fit.b.toFixed(2) + ' × log(TVL)' + (offset != null ? ' + ' + offset.toFixed(2) + ' (' + esc(r.category) + ' offset)' : '') + '</td></tr>' +
      '<tr><td>log(TVL)</td><td class="num">' + logTvl.toFixed(2) + '</td></tr>' +
      '<tr><td>Lognormal mean correction</td><td class="num">+ ' + smearing.toFixed(2) + ' (sigma²/2)</td></tr>' +
      '<tr><td>Fitted value if it launched today</td><td class="num"><b>' + money(r.fitted_value_usd) + '</b></td></tr>' +
      '<tr><td>Launch odds (peer propensity)</td><td class="num"><b>' + pct(r.odds, 1) + '</b></td></tr>' +
      '<tr><td>Expected value = fitted value × launch odds (this is the board\'s implied value; board rank #' + r.rank + ')</td><td class="num"><b>' + money(r.ev_usd) + '</b></td></tr>' +
      '</table></div>' +
      '<h3>What moves the odds (log-odds contributions)</h3><div class="math"><table>' +
      factorLine('Tokenless age', f.age) + factorLine('Seven-day momentum', f.momentum) +
      factorLine('Category token propensity', f.category) + factorLine('Chain breadth', f.chains) +
      factorLine('Size (log TVL vs mean)', f.size) +
      '</table></div>' +
      '<h3>Farm verdict: ' + farm.verdict + '</h3><div class="math"><table>' +
      '<tr><td>Expected reward (EV × ' + (farm.alloc_share * 100).toFixed(3) + '% effective share)</td><td class="num">' + money(farm.expected_reward_usd) + '</td></tr>' +
      '<tr><td>Setup + gas budget</td><td class="num">$' + farm.cost_usd[0] + '–$' + farm.cost_usd[1] + '</td></tr>' +
      '<tr><td>Time</td><td class="num">' + farm.hours_per_week + ' h/week × ' + farm.campaign_weeks + ' weeks</td></tr>' +
      '<tr><td>Expected net per hour</td><td class="num"><b>$' + farm.net_per_hour_usd.toFixed(2) + '/h</b></td></tr>' +
      '</table><p class="note">Verdict thresholds: FARM at $25/h or more, MARGINAL at $5/h or more, SKIP below $5/h. The share, costs and hours above are the mid-size-farmer assumptions behind this verdict — change them and some verdicts flip.</p></div>' +
      '<h3>Farm plan</h3><ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    el('scrim').hidden = false;
    el('d-close').focus();
  }

  function closeDetail() {
    el('scrim').hidden = true;
    if (location.hash.indexOf('detail=') >= 0) history.replaceState(null, '', location.pathname);
  }

  // --- Wiring --------------------------------------------------------------
  function applyHash() {
    var hash = location.hash.replace(/^#/, '');
    var params = {};
    hash.split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv[0]) params[kv[0]] = decodeURIComponent(kv[1] || '');
    });
    if (params.verdict) { state.verdict = params.verdict; el('verdict').value = params.verdict; }
    if (params.cat) { state.cat = params.cat; el('cat').value = params.cat; }
    if (params.wl === '1') { state.wl = true; el('wl').checked = true; }
    render();
    if (params.detail) openDetail(params.detail);
  }

  el('q').addEventListener('input', function () { state.q = this.value; render(); });
  el('cat').addEventListener('change', function () { state.cat = this.value; render(); });
  el('chain').addEventListener('change', function () { state.chain = this.value; render(); });
  el('verdict').addEventListener('change', function () { state.verdict = this.value; render(); });
  el('wl').addEventListener('change', function () { state.wl = this.checked; render(); });
  el('reset').addEventListener('click', function () {
    state = { q: '', cat: '', chain: '', verdict: '', wl: false, sort: 'rank', dir: 1 };
    el('q').value = ''; el('cat').value = ''; el('chain').value = ''; el('verdict').value = ''; el('wl').checked = false;
    render();
  });
  Array.prototype.forEach.call(document.querySelectorAll('#board th.sortable'), function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'name' || key === 'category' ? 1 : -1; if (key === 'rank') state.dir = 1; }
      render();
    });
  });
  el('rows').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  el('rows').addEventListener('keydown', function (ev) {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('tr[data-slug]')) {
      ev.preventDefault();
      openDetail(ev.target.getAttribute('data-slug'));
    }
  });
  el('d-close').addEventListener('click', closeDetail);
  el('scrim').addEventListener('click', function (ev) { if (ev.target === this) closeDetail(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeDetail(); });

  renderMeta();
  fillFilters();
  applyHash();
})();
