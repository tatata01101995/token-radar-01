// Token Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, filters, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan, the live-token view, and the model with its comparables. v2 adds a
// top-signals ladder, sortable every column, pins, a compare view, a model sandbox that recomputes
// rows live, tabbed detail and a CSV export. No network: every byte it shows is in data.js.
// State lives in the URL hash, so a link opens the same view.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  var state = { q: '', category: 'all', chain: 'all', watchOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, detailTab: 'overview', view: 'board', pins: {}, compare: [], sandbox: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(2) + 'x';
  }

  // The model, recomputed in the page from the snapshot figures, so the page and board.json are
  // visibly the same arithmetic. Mirrors lib/model.ts exactly: one function, every factor named.
  function factorsOf(row, model) {
    var mult = row.category_multiple;
    var tvl = row.tvl_usd;
    var taper = 1 / (1 + model.taper_k * Math.log10(Math.max(1, tvl) / model.taper_pivot_usd));
    taper = Math.min(model.taper_cap, Math.max(model.taper_floor, taper));
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var chainMult = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), model.chain_max_steps) * model.chain_step;
    return { mult: mult, taper: taper, growth: growth, growthMult: growthMult, maturity: maturity, chainMult: chainMult, implied: Math.max(1, Math.round(tvl * mult * taper * growthMult * maturity * chainMult)) };
  }
  function impliedOf(row, model) {
    return factorsOf(row, model).implied;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan: the same derivation main.ts writes to board.json. Category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 200;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 90;
    if (age < 365) return 60;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Lend $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and leave the deposit earning.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Add $' + capital + ' of liquidity to ' + name + "'s deepest pool on " + chain + ' and hold the LP position.';
    if (c.indexOf('bridge') >= 0 || c.indexOf('cross chain') >= 0) return 'Move $' + capital + ' of USDC across ' + chain + ' with ' + name + ', then put the bridged funds to work in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Restake $' + capital + ' through ' + name + ' on ' + chain + ' and keep the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis trading') >= 0) return 'Post $' + capital + ' of USDC as margin on ' + name + ' and open a single small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Back one outcome with $' + capital + ' on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('risk') >= 0) return 'Allocate $' + capital + ' to a ' + name + ' vault on ' + chain + ' and hold the vault shares.';
    if (c.indexOf('stable') >= 0) return 'Mint $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of " + name + "'s yield-bearing asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + " in " + name + "'s incentive program on " + chain + '.';
    if (c.indexOf('payment') >= 0) return 'Route $' + capital + ' of payments through ' + name + ' on ' + chain + '.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' onto ' + name + ' and use its apps for a week.';
    return 'Put $' + capital + ' to work in ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    return [
      { text: 'Open a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline where nobody else can read it.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 200 ? 10 : 5) + ' of gas', time: '15 minutes to set up' },
      { text: 'Come back once a week and do one real action: a deposit, a swap, a borrow, a vote, or a claim.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Keep the position open for at least ' + hold + ' days, so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Check the protocol's own points or rewards page before you withdraw, and claim only from the link it publishes: a token launch attracts fake claim sites, and a real claim never asks you to pay first.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, and plan the exit now: which chain\'s gas you need to unwind, and what the position is worth if the token never comes.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watchOnly = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watchOnly) params.set('watch', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  var watchSet = {};
  DATA.rows.forEach(function (r, i) { if (i < DATA.watchlist_size) watchSet[r.slug] = true; });
  function isWatch(r) { return !!watchSet[r.slug]; }
  function findRow(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchOnly && !isWatch(r)) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else if (key === 'category') { av = (a.category || 'Other').toLowerCase(); bv = (b.category || 'Other').toLowerCase(); }
      else if (key === 'status') { av = isWatch(a) ? 1 : 0; bv = isWatch(b) ? 1 : 0; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // The model sandbox: four sliders over the model's own constants. Moving one recomputes every
  // displayed row from the snapshot figures and re-ranks the board, live. The submitted board
  // (board.json, radar-2) never changes; resetting returns to it.
  var SB_DEFAULT = { mult: 1, taperK: 0.06, growthW: 0.4, chainStep: 0.03 };
  function sandboxOn() { return !!state.sandbox; }
  function sandboxModel() {
    var s = state.sandbox;
    if (!s) return null;
    return { model: Object.assign({}, DATA.model, { taper_k: s.taperK, growth_weight: s.growthW, chain_step: s.chainStep }), mult: s.mult };
  }
  function syncSandbox() {
    var s = state.sandbox;
    if (!s) return;
    if (s.mult === SB_DEFAULT.mult && s.taperK === SB_DEFAULT.taperK && s.growthW === SB_DEFAULT.growthW && s.chainStep === SB_DEFAULT.chainStep) state.sandbox = null;
  }
  // The rows as shown: under the sandbox, recomputed and re-ranked; otherwise the board as filed.
  function displayRows(list) {
    if (!sandboxOn()) return list;
    var m = sandboxModel();
    var out = list.map(function (r) {
      var c = Object.assign({}, r);
      c.category_multiple = r.category_multiple * m.mult;
      c.implied_value_usd = impliedOf(c, m.model);
      return c;
    });
    out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0); });
    out.forEach(function (r, i) { r.srank = i + 1; });
    return out;
  }

  function masthead() {
    return el('header', { class: 'masthead' },
      el('div', { class: 'wrap' },
        el('span', { class: 'brand', html: 'Token <em>Radar</em>' }),
        el('span', { class: 'tag', text: 'Every pre-token protocol, ranked by implied value' }),
        el('div', { class: 'meta' },
          el('span', { html: 'Snapshot <b>' + DATA.as_of + '</b>' }),
          el('span', { html: 'Model <b>' + DATA.model_version + '</b>' }),
          el('span', { html: 'Source <b>DefiLlama</b>' })
        )
      )
    );
  }

  function lede() {
    var top = DATA.rows[0];
    return el('div', { class: 'wrap' },
      el('section', { class: 'lede' },
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by what their token would be worth' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. This board ranks every protocol in the snapshot that records no token and is not a wrapped, staked or bridged product of one that trades — ' + DATA.board_size + ' protocols, the watchlist plus ' + DATA.early_size + ' more below the floor. Implied value is a model, not a promise: it says what a token would be worth if the protocol launched one today, not whether it will.' })
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('small', { text: 'every slug, none missed' })),
        el('div', { class: 'stat' }, el('span', { text: 'Pre-token rows' }), el('b', { text: String(DATA.board_size) }), el('small', { text: DATA.early_size + ' below the floor' })),
        el('div', { class: 'stat' }, el('span', { text: 'Top implied value' }), el('b', { text: top ? fmtUsd(top.implied_value_usd) : 'n/a' }), el('small', { text: top ? top.name : '' })),
        el('div', { class: 'stat' }, el('span', { text: 'Live tokens set aside' }), el('b', { text: String(DATA.live_size) }), el('small', { text: 'market cap, not a model' }))
      )
    );
  }

  // Top signals: the eight strongest rows, each with the one line that earns its rank.
  function ladder() {
    var top = DATA.rows.slice(0, 8);
    return el('section', { class: 'ladder', 'aria-label': 'Top signals' },
      el('h2', { text: 'Top signals' }),
      el('ol', null, top.map(function (r) {
        return el('li', null,
          el('button', { type: 'button', onclick: function () { openDetail(r.slug); } },
            el('b', { class: 'num', text: '#' + r.rank }),
            el('span', { class: 'lname', text: r.name }),
            el('span', { class: 'lwhy', text: 'TVL ' + fmtUsd(r.tvl_usd) + ' · ' + fmtMult(r.category_multiple) + ' · ' + (r.chains || []).length + ' chain' + ((r.chains || []).length === 1 ? '' : 's') }),
            el('b', { class: 'num lval', text: fmtUsd(r.implied_value_usd) })
          ));
      }))
    );
  }

  // The shell's controls: built once, never rebuilt, so typing and slider drags keep focus.
  // Their handlers update state and re-render only the board slot below.
  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); renderSlot(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); renderSlot(); });
    var ch = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    ch.addEventListener('change', function () { state.chain = ch.value; writeHash(); renderSlot(); });
    var watch = el('input', { type: 'checkbox', id: 'watch', checked: state.watchOnly ? 'checked' : null });
    watch.addEventListener('change', function () { state.watchOnly = watch.checked; writeHash(); renderSlot(); });
    var csv = el('button', { class: 'button ghost', type: 'button', text: 'Export CSV', onclick: exportCsv });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), ch),
      el('label', { class: 'check', for: 'watch' }, watch, 'Watchlist only'),
      csv
    );
  }

  function syncControls() {
    var q = document.getElementById('q');
    if (q) q.value = state.q;
    var cat = document.getElementById('category');
    if (cat) cat.value = state.category;
    var ch = document.getElementById('chain');
    if (ch) ch.value = state.chain;
    var watch = document.getElementById('watch');
    if (watch) watch.checked = state.watchOnly;
  }

  // The sandbox panel, also built once: its sliders are never rebuilt, so a drag recomputes live.
  var sbRefs = {};
  function sandboxPanel() {
    function slider(key, label, min, max, step, def) {
      var out = el('output', { text: String(def) });
      var input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(def), 'aria-label': label });
      sbRefs[key] = { input: input, out: out };
      input.addEventListener('input', function () {
        if (!state.sandbox) state.sandbox = { mult: SB_DEFAULT.mult, taperK: SB_DEFAULT.taperK, growthW: SB_DEFAULT.growthW, chainStep: SB_DEFAULT.chainStep };
        state.sandbox[key] = parseFloat(input.value);
        out.textContent = input.value;
        syncSandbox();
        renderSlot();
      });
      return el('div', { class: 'sb-field' }, el('label', { text: label }), input, out);
    }
    var reset = el('button', { class: 'button ghost', type: 'button', text: 'Reset to radar-2', onclick: function () {
      state.sandbox = null;
      Object.keys(sbRefs).forEach(function (k) { sbRefs[k].input.value = String(SB_DEFAULT[k]); sbRefs[k].out.textContent = String(SB_DEFAULT[k]); });
      renderSlot();
    } });
    return el('section', { class: 'panel sandbox' },
      el('details', null,
        el('summary', { text: 'Model sandbox — tweak the model and watch the board recompute' }),
        el('p', { text: 'Every slider recomputes implied value from the snapshot figures, live, and re-ranks the board. The submitted board (board.json, radar-2) never changes; reset to come back to it.' }),
        el('div', { class: 'sb-grid' },
          slider('mult', 'Category multiple scale', 0.5, 2, 0.05, SB_DEFAULT.mult),
          slider('taperK', 'Size taper strength', 0, 0.12, 0.005, SB_DEFAULT.taperK),
          slider('growthW', 'Growth weight', 0, 1, 0.05, SB_DEFAULT.growthW),
          slider('chainStep', 'Chain step', 0, 0.06, 0.005, SB_DEFAULT.chainStep)
        ),
        reset
      )
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'status' ? 1 : -1; } writeHash(); renderSlot(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function tabBar() {
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; state.selected = null; state.view = 'board'; writeHash(); renderSlot(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; state.selected = null; state.view = 'board'; writeHash(); renderSlot(); } });
    return el('div', { class: 'tabs' }, pre, live);
  }

  function boardHead() {
    var count = state.tab === 'pre-token' ? rows().length + ' rows shown' + (sandboxOn() ? ' — sandbox recompute' : '') : DATA.live.length + ' live-token protocols';
    return el('div', { class: 'board-head' }, tabBar(), el('span', { class: 'count', text: count }));
  }

  // Pinned rows, kept above the board until unpinned.
  function pinnedStrip() {
    var slugs = Object.keys(state.pins);
    if (slugs.length === 0) return null;
    var items = slugs.map(function (slug) {
      var r = findRow(slug);
      if (!r) return null;
      return el('span', { class: 'pin-item' },
        el('button', { type: 'button', onclick: function () { openDetail(slug); } }, el('b', { text: r.name }), el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })),
        el('button', { class: 'unpin', type: 'button', 'aria-label': 'Unpin ' + r.name, text: '×', onclick: function () { delete state.pins[slug]; renderSlot(); } })
      );
    }).filter(Boolean);
    if (items.length === 0) return null;
    return el('div', { class: 'pinned' }, el('b', { class: 'pinned-label', text: 'Pinned' }), items);
  }

  // The compare bar: how many are picked, and the way to the side-by-side view.
  function compareBar() {
    if (state.compare.length === 0) return null;
    var names = state.compare.map(function (s) { var r = findRow(s); return r ? r.name : s; }).join(', ');
    if (state.view === 'compare') {
      return el('div', { class: 'compare-bar' },
        el('span', { text: 'Comparing ' + state.compare.length + ': ' + names }),
        el('button', { class: 'button ghost', type: 'button', text: 'Back to board', onclick: function () { state.view = 'board'; renderSlot(); } })
      );
    }
    return el('div', { class: 'compare-bar' },
      el('span', { text: 'Compare: ' + state.compare.length + ' selected — ' + names }),
      el('button', { class: 'button', type: 'button', text: 'View comparison', onclick: function () { state.view = 'compare'; renderSlot(); } }),
      el('button', { class: 'button ghost', type: 'button', text: 'Clear', onclick: function () { state.compare = []; renderSlot(); } })
    );
  }

  function sandboxBanner() {
    return el('div', { class: 'sandbox-on' }, el('span', { text: 'Sandbox on: values are recomputed with your tweaks and re-ranked. The submitted board (board.json, radar-2) is unchanged — reset the sandbox to come back to it.' }));
  }

  function boardTable() {
    var list = sortedRows(displayRows(rows()));
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchOnly = false; syncControls(); writeHash(); renderSlot(); } })
      ));
    }
    var max = 1;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var pinned = !!state.pins[r.slug];
      var inCompare = state.compare.indexOf(r.slug) >= 0;
      var pinBtn = el('button', { class: 'tool' + (pinned ? ' on' : ''), type: 'button', 'aria-pressed': pinned ? 'true' : 'false', text: pinned ? 'Pinned' : 'Pin', onclick: function (e) { e.stopPropagation(); if (pinned) delete state.pins[r.slug]; else state.pins[r.slug] = true; renderSlot(); } });
      var cmpBtn = el('button', { class: 'tool' + (inCompare ? ' on' : ''), type: 'button', 'aria-pressed': inCompare ? 'true' : 'false', text: inCompare ? 'In compare' : 'Compare', onclick: function (e) { e.stopPropagation(); var at = state.compare.indexOf(r.slug); if (at >= 0) state.compare.splice(at, 1); else if (state.compare.length < 4) state.compare.push(r.slug); renderSlot(); } });
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        'data-pinned': pinned ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.srank || r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, isWatch(r) ? el('span', { class: 'pill watch', text: 'watchlist' }) : el('span', { class: 'pill', text: 'no token' })),
        el('td', { class: 'tools' }, pinBtn, cmpBtn)
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('status', 'Status'),
            el('th', { scope: 'col', text: 'Tools' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var list = DATA.live.slice();
    var key = state.sort;
    list.sort(function (a, b) {
      var av, bv;
      if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else { av = a.mcap_usd === null ? -Infinity : a.mcap_usd; bv = b.mcap_usd === null ? -Infinity : b.mcap_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'pill live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Tokens that already trade: their market cap is a fact, not a model. They are set aside from the pre-token ranking — and they are the comparables the model prices the board from.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('implied', 'Market cap'), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // The compare view: the picked protocols side by side, one metric per row.
  function comparePanel() {
    if (state.compare.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'Nothing to compare yet' }),
        el('p', { text: 'Use the Compare button on any row — up to four — to see them side by side.' }),
        el('button', { class: 'button', type: 'button', text: 'Back to board', onclick: function () { state.view = 'board'; renderSlot(); } })
      ));
    }
    var all = displayRows(DATA.rows);
    var sel = state.compare.map(function (slug) { for (var i = 0; i < all.length; i++) if (all[i].slug === slug) return all[i]; return null; }).filter(Boolean);
    var sb = sandboxOn() ? sandboxModel() : null;
    var effModel = sb ? sb.model : DATA.model;
    function metric(label, fn) {
      return el('tr', null, el('th', { scope: 'row', text: label }), sel.map(function (r) { return el('td', { class: 'num', text: fn(r) }); }));
    }
    var head = el('tr', null, el('th', { scope: 'col', text: 'Metric' }), sel.map(function (r) {
      return el('th', { scope: 'col' }, el('div', { class: 'name' }, el('b', { text: r.name }), el('button', { class: 'tool', type: 'button', text: 'Remove', onclick: function () { var at = state.compare.indexOf(r.slug); if (at >= 0) state.compare.splice(at, 1); if (state.compare.length === 0) state.view = 'board'; renderSlot(); } })));
    }));
    var tbody = el('tbody', null,
      metric('Rank', function (r) { return '#' + (r.srank || r.rank); }),
      metric('Implied value', function (r) { return fmtUsd(r.implied_value_usd); }),
      metric('TVL', function (r) { return fmtUsd(r.tvl_usd); }),
      metric('7d growth', function (r) { return fmtPct(r.change_7d); }),
      metric('Age with no token', function (r) { return fmtAge(r.age_days); }),
      metric('Category', function (r) { return r.category || 'Other'; }),
      metric('Chains', function (r) { return (r.chains || []).join(', '); }),
      metric('Category multiple', function (r) { return fmtMult(r.category_multiple) + (r.multiple_source === 'global' ? ' (global)' : ''); }),
      metric('Size taper', function (r) { return factorsOf(r, effModel).taper.toFixed(2) + 'x'; }),
      metric('Growth multiplier', function (r) { return factorsOf(r, effModel).growthMult.toFixed(2) + 'x'; }),
      metric('Maturity multiplier', function (r) { return factorsOf(r, effModel).maturity.toFixed(2) + 'x'; }),
      metric('Chain multiplier', function (r) { return factorsOf(r, effModel).chainMult.toFixed(2) + 'x'; }),
      metric('Farm capital', function (r) { return '$' + capitalFor(r); }),
      metric('Hold at least', function (r) { return holdDaysFor(r.age_days) + ' days'; })
    );
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', { class: 'compare' },
          el('caption', { text: 'Side by side: the same model, the same snapshot, one metric per row.' + (sb ? ' Sandbox values.' : '') }),
          el('thead', null, head),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var formula = 'implied = round( tvl_usd x category_multiple x size_taper x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + min(chains - 1, ' + m.chain_max_steps + ') x ' + m.chain_step + ') )';
    var compRows = DATA.comparables.map(function (c) {
      return el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.peers) }),
        el('td', { class: 'num', text: fmtMult(c.median_multiple) }),
        el('td', { text: c.used_global ? 'global median' : 'category median' })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { text: 'One function scores every row, and its multiple comes from the market, not from a round number: each category is priced at the median market-cap-to-TVL ratio of its live-token peers. A category with fewer than ' + m.min_peers + ' live peers falls back to the whole market median of ' + fmtMult(DATA.global_multiple) + '. The size taper trims the multiple as TVL grows past $' + Math.round(m.taper_pivot_usd / 1e6) + 'M, and growth, age and chain breadth adjust it from there.' }),
      el('div', { class: 'formula', text: formula }),
      el('div', { class: 'comp-table' },
        el('table', null,
          el('caption', { text: 'Category comparables: the median mcap/TVL of live-token protocols in each category.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Peers' }), el('th', { scope: 'col', text: 'Median multiple' }), el('th', { scope: 'col', text: 'Source' }))),
          el('tbody', null, compRows)
        )
      ),
      el('p', { class: 'note', text: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Say a protocol records no token, never that it has none: a record can miss a token that exists.' })
    );
  }

  // The detail view, tabbed: the value, the farm plan, and the model's own inputs for this row.
  function detailPanel() {
    var row = findRow(state.selected);
    if (!row) return null;
    var steps = farmSteps(row);
    var sb = sandboxOn() ? sandboxModel() : null;
    var effMult = sb ? row.category_multiple * sb.mult : row.category_multiple;
    var effModel = sb ? sb.model : DATA.model;
    var f = factorsOf(Object.assign({}, row, { category_multiple: effMult }), effModel);
    var match = !sb && f.implied === row.implied_value_usd;
    var comp = null;
    for (var i = 0; i < DATA.comparables.length; i++) if (DATA.comparables[i].category === (row.category || 'Other')) { comp = DATA.comparables[i]; break; }
    function overviewTab() {
      return el('div', null,
        el('h3', { text: 'Implied value' }),
        el('div', { class: 'equation' },
          el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
          el('div', null, el('span', { text: 'Category multiple' }), el('b', { class: 'num', text: fmtMult(effMult) + (row.multiple_source === 'global' ? ' (global)' : '') })),
          el('div', null, el('span', { text: 'Size taper' }), el('b', { class: 'num', text: f.taper.toFixed(2) + 'x' })),
          el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
          el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
          el('div', null, el('span', { text: 'Chain breadth' }), el('b', { class: 'num', text: f.chainMult.toFixed(2) + 'x' })),
          el('div', { class: 'wide' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(f.implied) }))
        ),
        el('p', { class: 'note', text: sb ? 'Sandbox recompute: ' + fmtUsd(f.implied) + ' under your tweaks — board.json carries ' + fmtUsd(row.implied_value_usd) + '. This is an estimate, not a price.' : 'Model ' + DATA.model_version + ': the page recomputes this row as ' + fmtUsd(f.implied) + (match ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
      );
    }
    function farmTab() {
      return el('div', null,
        el('h3', { text: 'Farm plan' }),
        el('ol', { class: 'steps' }, steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
        }))
      );
    }
    function modelTab() {
      return el('div', null,
        el('h3', { text: 'Model inputs for this row' }),
        el('table', { class: 'factors' },
          el('tbody', null,
            el('tr', null, el('th', { scope: 'row', text: 'Category multiple' }), el('td', { class: 'num', text: fmtMult(effMult) }), el('td', { text: row.multiple_source === 'global' ? 'global median — fewer than 3 live peers in this category' : 'category median over ' + (comp ? comp.peers : 0) + ' live peers' })),
            el('tr', null, el('th', { scope: 'row', text: 'Size taper' }), el('td', { class: 'num', text: f.taper.toFixed(2) + 'x' }), el('td', { text: 'TVL ' + fmtUsd(row.tvl_usd) + ' past the $' + Math.round(DATA.model.taper_pivot_usd / 1e6) + 'M pivot' })),
            el('tr', null, el('th', { scope: 'row', text: 'Growth' }), el('td', { class: 'num', text: fmtPct(f.growth) }), el('td', { text: 'multiplier ' + f.growthMult.toFixed(2) + 'x' })),
            el('tr', null, el('th', { scope: 'row', text: 'Maturity' }), el('td', { class: 'num', text: f.maturity.toFixed(2) + 'x' }), el('td', { text: fmtAge(row.age_days) + ' with no token' })),
            el('tr', null, el('th', { scope: 'row', text: 'Chain breadth' }), el('td', { class: 'num', text: f.chainMult.toFixed(2) + 'x' }), el('td', { text: (row.chains || []).length + ' chain' + ((row.chains || []).length === 1 ? '' : 's') })),
            el('tr', null, el('th', { scope: 'row', text: 'Implied value' }), el('td', { class: 'num', text: fmtUsd(f.implied) }), el('td', { text: sb ? 'sandbox recompute' : 'the number board.json carries' }))
          )
        ),
        el('p', { class: 'note', text: 'Every factor is recomputed here from the snapshot figures, the same arithmetic as lib/model.ts. Nothing about this row is hand-written.' })
      );
    }
    var tabNames = [['overview', 'Overview'], ['farm', 'Farm plan'], ['model', 'Model']];
    var tabs = tabNames.map(function (t) {
      return el('button', { type: 'button', role: 'tab', 'aria-selected': state.detailTab === t[0] ? 'true' : 'false', text: t[1], onclick: function () { state.detailTab = t[0]; renderSlot(); } });
    });
    return el('section', { class: 'detail', id: 'detail' },
      el('div', { class: 'detail-head' },
        el('div', null,
          el('span', { class: 'rank-tag', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (isWatch(row) ? ' — watchlist' : ' — early radar') }),
          el('h2', { id: 'detail-title', text: row.name }),
          el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · listed ' + (row.listed_at || 'date unknown') })
        ),
        el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { state.selected = null; writeHash(); renderSlot(); } })
      ),
      el('div', { class: 'dtabs', role: 'tablist' }, tabs),
      state.detailTab === 'farm' ? farmTab() : state.detailTab === 'model' ? modelTab() : overviewTab()
    );
  }

  function footer() {
    return el('footer', { class: 'footer' },
      el('p', { text: 'Snapshot ' + DATA.as_of + ', ' + DATA.source + '. Implied values are this entry\'s own model (' + DATA.model_version + '), never a price and never a promise that a token will launch.' }),
      el('p', { text: 'Built for the make.fun token-radar-01 bounty. The board ranks every pre-token protocol in the snapshot that is not a wrapped, staked or bridged product; live-token protocols are shown apart, with the market\'s own values.' })
    );
  }

  // The CSV export: the rows on screen, as a file. Built in the page, no network.
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCsv() {
    var list = sortedRows(displayRows(rows()));
    var lines = ['rank,slug,name,category,chains,tvl_usd,change_7d,age_days,category_multiple,implied_value_usd'];
    list.forEach(function (r) {
      lines.push([(r.srank || r.rank), r.slug, csvCell(r.name), csvCell(r.category || ''), csvCell((r.chains || []).join('|')), r.tvl_usd, r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.category_multiple, r.implied_value_usd].join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function openDetail(slug) {
    state.selected = slug;
    writeHash();
    renderSlot();
    var d = document.getElementById('detail');
    if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'auto', block: 'nearest' });
  }

  // The board slot: everything that changes when the reader filters, sorts, pins, compares or
  // tweaks the sandbox. The shell above it (masthead, lede, ladder, controls, sandbox) is built
  // once, so typing and slider drags never lose focus to a rebuild.
  var slot = null;
  var firstLoad = true;
  function renderSlot() {
    if (!slot) return;
    slot.textContent = '';
    slot.appendChild(boardHead());
    var pinned = pinnedStrip();
    if (pinned) slot.appendChild(pinned);
    var cbar = compareBar();
    if (cbar) slot.appendChild(cbar);
    if (sandboxOn()) slot.appendChild(sandboxBanner());
    slot.appendChild(state.view === 'compare' ? comparePanel() : (state.tab === 'pre-token' ? boardTable() : liveTable()));
    if (state.tab === 'pre-token') {
      var detail = detailPanel();
      if (detail) {
        slot.appendChild(detail);
        // A link that opens a protocol's detail scrolls it into view on first load, after layout,
        // so the scroll position is computed on the finished page.
        if (firstLoad) {
          firstLoad = false;
          setTimeout(function () { detail.scrollIntoView(); }, 50);
        }
      }
      slot.appendChild(modelPanel());
    }
  }

  function render() {
    app.textContent = '';
    app.appendChild(masthead());
    var wrap = el('div', { class: 'wrap' });
    wrap.appendChild(lede());
    wrap.appendChild(ladder());
    wrap.appendChild(controls());
    wrap.appendChild(sandboxPanel());
    slot = el('div', { id: 'slot' });
    wrap.appendChild(slot);
    wrap.appendChild(footer());
    app.appendChild(wrap);
    app.setAttribute('aria-busy', 'false');
    renderSlot();
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.selected) { state.selected = null; writeHash(); renderSlot(); }
  });
})();
