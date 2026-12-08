// Token Launch Radar dashboard logic. Reads window.BOARD (written by main.ts into
// ../data.js), renders the ranked board, wires filters and column sorting, and
// opens a per-protocol detail view showing the value-model math and farm plan.
(function () {
  'use strict';
  var data = window.BOARD || { meta: {}, rows: [] };
  var rows = data.rows.slice();
  var meta = data.meta || {};
  var maxValue = rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);

  var state = { q: '', cat: '', chain: '', watchOnly: false, sortKey: 'rank', sortDir: 1 };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtUsd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }
  function fmtFull(n) { return '$' + n.toLocaleString('en-US'); }
  function fmtChange(c) {
    if (c === null || c === undefined) return '<span class="flat">n/a</span>';
    var cls = c > 0.05 ? 'up' : c < -0.05 ? 'down' : 'flat';
    var sign = c > 0 ? '+' : '';
    return '<span class="' + cls + '">' + sign + c.toFixed(1) + '%</span>';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'n/a';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    if (d >= 30) return Math.round(d / 30) + 'mo';
    return d + 'd';
  }
  // At-a-glance signals a farmer scans for: momentum, seasoning, breadth.
  function chips(r) {
    var out = [];
    if (r.change_7d !== null && r.change_7d !== undefined && r.change_7d >= 10) out.push('<span class="chip hot">HOT +10% wk</span>');
    if (r.age_days !== null && r.age_days !== undefined && r.age_days >= 730) out.push('<span class="chip seasoned">2Y+ TOKENLESS</span>');
    if ((r.chains || []).length >= 5) out.push('<span class="chip wide">' + r.chains.length + ' CHAINS</span>');
    return out.length ? '<span class="chips">' + out.join('') + '</span>' : '';
  }

  function renderStats() {
    var covered = rows.filter(function (r) { return r.watchlist; }).length;
    var stats = [
      [rows.length, 'protocols ranked'],
      [fmtUsd(meta.total_implied_usd || 0), 'total implied value'],
      [covered + ' / ' + (meta.watchlist_size || 40), 'watchlist covered'],
      [String(meta.live_size || 0), 'with token, set aside'],
      [meta.as_of || '', 'snapshot date'],
    ];
    $('stats').innerHTML = stats.map(function (s) {
      return '<div class="stat"><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>';
    }).join('');
    $('footmeta').textContent =
      'Snapshot of ' + (meta.as_of || '') + ' · ' + (meta.protocols_total || 0) +
      ' protocols scanned · watchlist floor ' + fmtFull(meta.floor_usd || 0) +
      ' TVL · ' + (meta.early_size || 0) + ' early protocols below the floor included.';
  }

  function fillSelects() {
    var cats = {}, chains = {};
    rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      (r.chains || []).forEach(function (c) { chains[c] = 1; });
    });
    function fill(id, values, label) {
      var el = $(id);
      el.innerHTML = '<option value="">' + label + '</option>' + values.sort().map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
      }).join('');
    }
    fill('cat', Object.keys(cats), 'All categories');
    fill('chain', Object.keys(chains), 'All chains');
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function sorted(list) {
    var key = state.sortKey, dir = state.sortDir;
    return list.slice().sort(function (a, b) {
      var x = a[key], y = b[key];
      if (x === null || x === undefined) x = key === 'name' || key === 'category' ? '' : -Infinity;
      if (y === null || y === undefined) y = key === 'name' || key === 'category' ? '' : -Infinity;
      if (typeof x === 'string') return dir * x.localeCompare(y);
      return dir * (x - y);
    });
  }

  function rankCell(r) {
    if (r.rank <= 3) return '<span class="badge b' + r.rank + '">' + r.rank + '</span>';
    return '<span class="rank">' + r.rank + '</span>';
  }

  function render() {
    var list = sorted(filtered());
    $('showing').textContent =
      'Showing ' + list.length + ' of ' + rows.length + ' ranked protocols' +
      (state.watchOnly ? ' · watchlist only' : '') +
      (state.cat ? ' · ' + state.cat : '') +
      (state.chain ? ' · on ' + state.chain : '') + '. Click a row for its model math and farm plan.';
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.map(function (r) {
      var w = Math.max(2, Math.round((r.implied_value_usd / maxValue) * 100));
      return '<tr tabindex="0" data-slug="' + esc(r.slug) + '" aria-label="Details for ' + esc(r.name) + '">' +
        '<td class="num">' + rankCell(r) + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="wtag" title="On the house watchlist">W</span>' : '') + chips(r) +
        '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td class="cat">' + esc(r.category || '—') + '</td>' +
        '<td class="chains">' + esc((r.chains || []).slice(0, 3).join(', ')) + ((r.chains || []).length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtChange(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num val">' + fmtUsd(r.implied_value_usd) + '</td>' +
        '<td class="barcol"><div class="bar"><i style="width:' + w + '%"></i></div></td></tr>';
    }).join('');
    document.querySelectorAll('th.sortable').forEach(function (th) {
      var active = th.getAttribute('data-sort') === state.sortKey;
      th.classList.toggle('sorted', active);
      var base = th.getAttribute('data-label') || th.textContent.replace(/[▲▼]/g, '').trim();
      th.setAttribute('data-label', base);
      th.textContent = base + (active ? (state.sortDir === 1 ? ' ▲' : ' ▼') : '');
    });
  }

  function openDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var growth = r.change_7d === null || r.change_7d === undefined
      ? 'not reported (neutral)'
      : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '% in 7 days';
    var age = r.age_days === null || r.age_days === undefined
      ? 'listing date not reported (neutral)'
      : r.age_days + ' days (' + fmtAge(r.age_days) + ') with no token on record';
    var math =
      '<table class="math">' +
      '<tr><td>TVL (snapshot)</td><td>' + fmtFull(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Category multiple — ' + esc(r.category || 'default') + '</td><td>× ' + r.multiple.toFixed(2) + '</td></tr>' +
      '<tr><td>Momentum — ' + growth + '</td><td>× ' + r.momentum_factor.toFixed(3) + '</td></tr>' +
      '<tr><td>Age factor — ' + age + '</td><td>× ' + r.age_factor.toFixed(3) + '</td></tr>' +
      '<tr><td>Breadth — ' + (r.chains || []).length + ' chain(s)</td><td>× ' + r.breadth_factor.toFixed(3) + '</td></tr>' +
      '<tr class="total"><td>Implied launch value (rank #' + r.rank + ')</td><td>' + fmtFull(r.implied_value_usd) + '</td></tr>' +
      '</table>' +
      '<p class="worked">' + fmtFull(r.tvl_usd) + ' × ' + r.multiple.toFixed(2) + ' × ' + r.momentum_factor.toFixed(3) +
      ' × ' + r.age_factor.toFixed(3) + ' × ' + r.breadth_factor.toFixed(3) + ' = <strong>' + fmtFull(r.implied_value_usd) + '</strong>' +
      ' (' + (r.implied_value_usd / r.tvl_usd).toFixed(2) + '× its TVL; ' +
      ((r.implied_value_usd / (meta.total_implied_usd || r.implied_value_usd)) * 100).toFixed(2) + '% of the board total)</p>';
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    $('dbody').innerHTML =
      '<h2 id="dname">' + esc(r.name) + (r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="dsub">' + esc(r.category || 'Uncategorized') + ' · ' + esc((r.chains || []).join(', ')) +
      ' · records no token · rank #' + r.rank + ' of ' + rows.length + '</p>' +
      '<h3>The model math</h3>' + math +
      '<p class="note">Implied value = TVL × multiple × momentum × age × breadth, from snapshot figures only. ' +
      'It prices what a token would be worth if this record held; it does not predict that one will be issued.</p>' +
      '<h3>Farm plan</h3><ol>' + steps + '</ol>' +
      '<p class="note">Steps farmers typically take to be visible to a future distribution. Costs and times are typical budgets, not promises; nothing here is financial advice.</p>';
    $('scrim').hidden = false;
    $('dclose').focus();
  }

  function closeDetail() { $('scrim').hidden = true; }

  $('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; render(); });
  $('watchOnly').addEventListener('change', function (e) { state.watchOnly = e.target.checked; render(); });
  $('reset').addEventListener('click', function () {
    state = { q: '', cat: '', chain: '', watchOnly: false, sortKey: 'rank', sortDir: 1 };
    $('q').value = ''; $('cat').value = ''; $('chain').value = ''; $('watchOnly').checked = false;
    render();
  });
  document.querySelectorAll('th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sortKey === key) state.sortDir = -state.sortDir;
      else { state.sortKey = key; state.sortDir = key === 'rank' || key === 'name' || key === 'category' ? 1 : -1; }
      render();
    });
  });
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  $('rows').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
  });
  $('dclose').addEventListener('click', closeDetail);
  $('scrim').addEventListener('click', function (e) { if (e.target === $('scrim')) closeDetail(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  renderStats();
  fillSelects();
  render();
})();
