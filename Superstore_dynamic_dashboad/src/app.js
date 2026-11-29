(function () {
  'use strict';

  var root = document.getElementById('app');
  var SVGNS = 'http://www.w3.org/2000/svg';

  var C = {
    accent: '#38bdf8',
    accent2: '#818cf8',
    dim: '#334155',
    dim2: '#475569',
    loss: '#fb923c',
    text: '#e2e8f0',
    sub: '#94a3b8',
    grid: 'rgba(148,163,184,0.12)'
  };
  var MEASURES = { Sales: 'Sales', Profit: 'Profit' };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var state = { year: null, measure: 'Sales', segment: null, region: null, category: null, sub: null, month: null, playing: false };
  var data = { detail: [], daily: [], products: [], subCat: {}, years: [], segments: [], regions: [], categories: [], loadedAt: null };
  var tip = null, playTimer = null, uid = 0;

  // ---------- helpers ----------
  function extractData(result) { return result && Array.isArray(result.data) ? result.data : []; }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
  }
  function svg(tag, attrs, text) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
  }
  function money(v) {
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e6) { return s + '$' + (a / 1e6).toFixed(2) + 'M'; }
    if (a >= 1e3) { return s + '$' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K'; }
    return s + '$' + a.toFixed(0);
  }
  function pct(v) {
    if (v === null || !isFinite(v)) { return '—'; }
    return (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  }
  function uniq(rows, key) {
    var seen = {};
    rows.forEach(function (r) { if (r[key] !== null && r[key] !== undefined) { seen[r[key]] = true; } });
    return Object.keys(seen);
  }
  function renderError(msg) {
    root.textContent = '';
    var box = el('div', 'errbox');
    box.appendChild(el('p', 'error', 'Could not load data: ' + msg));
    root.appendChild(box);
  }
  function showTip(evt, lines) {
    if (!tip) { return; }
    tip.textContent = '';
    lines.forEach(function (l, i) { tip.appendChild(el('div', i === 0 ? 'tip-h' : '', l)); });
    tip.style.display = 'block';
    var x = evt.clientX + 14, y = evt.clientY + 14;
    if (x + tip.offsetWidth > window.innerWidth - 4) { x = evt.clientX - tip.offsetWidth - 14; }
    if (y + tip.offsetHeight > window.innerHeight - 4) { y = evt.clientY - tip.offsetHeight - 14; }
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { if (tip) { tip.style.display = 'none'; } }

  function countUp(node, to, fmt, ms) {
    var start = null;
    function step(t) {
      if (!start) { start = t; }
      var p = Math.min((t - start) / ms, 1);
      var e = 1 - Math.pow(1 - p, 3);
      node.textContent = fmt(to * e);
      if (p < 1) { requestAnimationFrame(step); }
    }
    node.textContent = fmt(0);
    requestAnimationFrame(step);
  }

  // ---------- data ----------
  // Static web build: data comes from data/superstore.js (window.SUPERSTORE), a snapshot of
  // Tableau's "Sample - Superstore" sample data, dictionary-encoded at order-line level.
  function loadData() {
    var src = window.SUPERSTORE;
    if (!src || !Array.isArray(src.rows)) { return Promise.reject(new Error('data/superstore.js not loaded')); }
    var D = src.dict, sc = src.subCategory || {};
    data.mode = 'rows';
    data.modeLabel = 'order-line detail';
    data.failures = [];
    data.detail = src.rows.map(function (r) {
      var sub = D.Sub[r[6]];
      return { Yr: r[0], Mo: r[1], Dy: r[2], Oid: r[3], Region: D.Region[r[4]], Segment: D.Segment[r[5]],
        Category: sc[sub], Sub: sub, Prod: D.Prod[r[7]], Orders: 0, Sales: r[8], Profit: r[9] };
    });
    data.daily = data.detail;
    data.products = data.detail;
    data.years = uniq(data.detail, 'Yr').map(Number).sort(function (a, b) { return a - b; });
    data.segments = uniq(data.detail, 'Segment').sort();
    data.regions = uniq(data.detail, 'Region').sort();
    data.categories = uniq(data.detail, 'Category').sort();
    data.subCat = {};
    data.detail.forEach(function (r) { data.subCat[r.Sub] = r.Category; });
    data.loadedAt = new Date();
    if (state.year === null || data.years.indexOf(state.year) < 0) { state.year = data.years[data.years.length - 1]; }
    return Promise.resolve();
  }

  // Exact distinct orders when order IDs are present; otherwise sum the per-group COUNTD
  // (exact within one sub-category, an approximation across several).
  function countOrders(rows) {
    if (data.mode === 'rows') {
      var seen = {}, n = 0;
      rows.forEach(function (r) { if (!seen[r.Oid]) { seen[r.Oid] = true; n++; } });
      return n;
    }
    return sum(rows, 'Orders');
  }

  // Year-to-date: when the selected year is the current calendar year, every year is cut at today's
  // month/day so the current year and the comparison years cover the same period.
  // "Today" is taken in US Pacific Time (DST handled by Intl), regardless of the viewer's own timezone.
  var TZ = 'America/Los_Angeles';
  function todayIn(tz) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' })
        .formatToParts(new Date());
      var o = {};
      parts.forEach(function (x) { o[x.type] = Number(x.value); });
      if (o.year && o.month && o.day) { return o; }
    } catch (e) { /* fall through to local date */ }
    var d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  }
  // Cutoff = the previous day in PT. Data rolls over at 00:00 PT: from then on, the day that just
  // ended is included. (On Jan 1 PT the cutoff is Dec 31, so the prior year shows as complete.)
  var TODAY, CUR_Y, CUR_M, CUR_D;
  function computeCutoff() {
    TODAY = todayIn(TZ);
    var cut = new Date(Date.UTC(TODAY.year, TODAY.month - 1, TODAY.day) - 864e5);
    CUR_Y = cut.getUTCFullYear(); CUR_M = cut.getUTCMonth() + 1; CUR_D = cut.getUTCDate();
  }
  computeCutoff();
  function ytdOn() { return state.year === CUR_Y; }
  function loadedPT() {
    try { return data.loadedAt.toLocaleString('en-US', { timeZone: TZ }) + ' PT'; }
    catch (e) { return data.loadedAt.toLocaleString('en-US'); }
  }
  // Effective last included day. In monthly fallback mode there is no day field, so the
  // cutoff falls back to the end of the previous full month.
  function cutDay() {
    if (data.mode === 'monthly') {
      var d = new Date(Date.UTC(CUR_Y, CUR_M - 1, 0));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
    }
    return { y: CUR_Y, m: CUR_M, d: CUR_D };
  }
  function asOf() { var c = cutDay(); return MON[c.m - 1] + ' ' + c.d + ', ' + c.y + ' PT'; }

  function filt(rows, year, opts) {
    opts = opts || {};
    var ytd = ytdOn();
    return rows.filter(function (r) {
      if (ytd) {
        if (r.Dy === null) { if (r.Mo >= CUR_M) { return false; } }
        else if (r.Mo > CUR_M || (r.Mo === CUR_M && r.Dy > CUR_D)) { return false; }
      }
      if (year !== undefined && year !== null && r.Yr !== year) { return false; }
      if (!opts.ignoreMonth && state.month && r.Mo !== state.month) { return false; }
      if (state.segment && r.Segment !== state.segment) { return false; }
      if (!opts.ignoreRegion && state.region && r.Region !== state.region) { return false; }
      if (state.category && r.Category !== undefined && r.Category !== state.category) { return false; }
      if (state.sub && r.Sub !== undefined && r.Sub !== state.sub) { return false; }
      return true;
    });
  }
  function sum(rows, key) { var s = 0; rows.forEach(function (r) { s += r[key]; }); return s; }
  function groupSum(rows, key) {
    var m = {};
    rows.forEach(function (r) {
      var k = r[key];
      if (!m[k]) { m[k] = { key: k, Sales: 0, Profit: 0 }; }
      m[k].Sales += r.Sales; m[k].Profit += r.Profit;
    });
    return Object.keys(m).map(function (k) { return m[k]; });
  }
  function daily(rows, m, nd) {
    var a = []; for (var i = 0; i < nd; i++) { a.push(0); }
    rows.forEach(function (r) { if (r.Dy >= 1 && r.Dy <= nd) { a[r.Dy - 1] += r[m]; } });
    return a;
  }
  function monthly(rows, m) {
    var a = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    rows.forEach(function (r) { if (r.Mo >= 1 && r.Mo <= 12) { a[r.Mo - 1] += r[m]; } });
    return a;
  }

  // ---------- playback (年の自動再生) ----------
  function togglePlay() {
    if (state.playing) { stopPlay(); render(); return; }
    state.playing = true;
    if (state.year === data.years[data.years.length - 1]) { state.year = data.years[0]; }
    render();
    playTimer = setInterval(function () {
      var i = data.years.indexOf(state.year);
      if (i >= data.years.length - 1) { stopPlay(); render(); return; }
      state.year = data.years[i + 1];
      render();
    }, 2200);
  }
  function stopPlay() { state.playing = false; if (playTimer) { clearInterval(playTimer); playTimer = null; } }

  // ---------- render ----------
  function render() {
    hideTip();
    root.classList.remove('go');
    root.textContent = '';
    var y = state.year, py = y - 1, m = state.measure;
    if (ytdOn() && state.month > CUR_M) { state.month = null; }
    var ytd = ytdOn();
    var per = (state.month ? MON[state.month - 1] + ' ' : '') + y + (ytd ? (state.month === CUR_M ? ' MTD' : state.month ? '' : ' YTD') : '');
    var hasPrior = data.years.indexOf(py) >= 0;
    var cur = filt(data.detail, y), prev = hasPrior ? filt(data.detail, py) : [];
    var curV = sum(cur, m), prevV = sum(prev, m);
    var yoy = hasPrior && prevV !== 0 ? (curV - prevV) / Math.abs(prevV) : null;

    // ===== Header =====
    var head = el('header', 'head');
    var left = el('div', 'head-l');
    var scope = [state.region, state.segment, state.category, state.sub].filter(Boolean);
    var eb = el('div', 'eyebrow');
    eb.appendChild(el('span', 'brand', 'SUPERSTORE'));
    var badge = el('span', ytd ? 'asof' : 'asof full');
    badge.appendChild(el('span', 'dot'));
    badge.appendChild(document.createTextNode(ytd ? 'YTD · THROUGH ' + asOf().toUpperCase() : 'FULL YEAR ' + y));
    eb.appendChild(badge);
    if (scope.length) { eb.appendChild(el('span', 'scope', scope.join(' / '))); }
    left.appendChild(eb);
    var hasProd = data.mode === 'rows', hasDay = data.mode !== 'monthly';
    var prodMode = state.sub && hasProd;
    var unitKey = prodMode ? 'Prod' : 'Sub', unitName = prodMode ? 'products' : 'sub-categories';
    var prodCur = prodMode ? filt(data.products, y) : [];
    var subs = groupSum(prodMode ? prodCur : cur, unitKey).sort(function (a, b) { return a.Profit - b.Profit; });
    var losers = subs.filter(function (s) { return s.Profit < 0; });
    var lossTotal = sum(losers, 'Profit');
    var title = el('h1');
    title.appendChild(document.createTextNode(per + ' ' + MEASURES[m] + ': '));
    title.appendChild(el('span', 'hl', money(curV)));
    if (yoy !== null) {
      title.appendChild(document.createTextNode(', '));
      title.appendChild(el('span', yoy >= 0 ? 'hl' : 'hl-loss', pct(yoy)));
      title.appendChild(el('span', 'title-sub', ytd ? ' vs same period ' + py : ' YoY'));
    }
    left.appendChild(title);
    left.appendChild(el('p', 'subhead', losers.length
      ? 'But ' + losers.length + ' ' + unitName + ' are losing money, ' + money(lossTotal) + ' in total — led by ' + losers[0].key + '.'
      : 'No ' + unitName + ' are losing money.'));
    left.appendChild(el('p', 'tznote', ytd
      ? 'ⓘ All dates are Pacific Time (PT). Includes data through the end of ' + asOf() +
        '; the previous day is added at 00:00 PT.'
      : 'ⓘ All dates are Pacific Time (PT). Showing the full calendar year ' + y + '.'));
    head.appendChild(left);

    var tl = el('div', 'timeline');
    var play = el('button', 'play' + (state.playing ? ' on' : ''), state.playing ? '❚❚' : '▶');
    play.title = state.playing ? 'Pause' : 'Play through years';
    play.addEventListener('click', togglePlay);
    tl.appendChild(play);
    data.years.forEach(function (yr) {
      var b = el('button', 'yr' + (yr === y ? ' on' : ''), String(yr));
      b.addEventListener('click', function () { stopPlay(); state.year = yr; render(); });
      tl.appendChild(b);
    });
    head.appendChild(tl);
    root.appendChild(head);

    // ===== Filters =====
    var ctr = el('div', 'controls');
    var seg = el('div', 'seg');
    ['Sales', 'Profit'].forEach(function (k) {
      var b = el('button', k === m ? 'on' : '', MEASURES[k]);
      b.addEventListener('click', function () { state.measure = k; render(); });
      seg.appendChild(b);
    });
    ctr.appendChild(seg);
    ctr.appendChild(chipGroup('Segment', data.segments, state.segment, function (v) { state.segment = v; render(); }));
    ctr.appendChild(chipGroup('Category', data.categories, state.category, function (v) {
      state.category = v;
      if (state.sub && v && data.subCat[state.sub] !== v) { state.sub = null; }
      render();
    }));
    var sw = el('div', 'chips');
    sw.appendChild(el('span', 'chips-label', 'Sub-Category'));
    var sel = el('select', 'select' + (state.sub ? ' on' : ''));
    var o0 = el('option', null, 'All'); o0.value = ''; sel.appendChild(o0);
    Object.keys(data.subCat).sort().filter(function (k) { return !state.category || data.subCat[k] === state.category; })
      .forEach(function (k) {
        var o = el('option', null, k); o.value = k;
        if (k === state.sub) { o.selected = true; }
        sel.appendChild(o);
      });
    sel.addEventListener('change', function () { selectSub(sel.value || null); });
    sw.appendChild(sel);
    ctr.appendChild(sw);
    var mg = chipGroup('Month', MON, state.month ? MON[state.month - 1] : null, function (v) {
      state.month = v ? MON.indexOf(v) + 1 : null; render();
    });
    if (ytd) {
      Array.prototype.forEach.call(mg.querySelectorAll('button'), function (b, i) {
        if (i + 1 > CUR_M) { b.disabled = true; b.classList.add('off'); b.title = 'Not yet — after ' + asOf(); }
      });
    }
    ctr.appendChild(mg);
    if (state.region) {
      var rc = el('button', 'chip on', 'Region: ' + state.region + ' ✕');
      rc.addEventListener('click', function () { state.region = null; render(); });
      ctr.appendChild(rc);
    }
    var reset = el('button', 'reset', 'Reset');
    reset.addEventListener('click', function () {
      stopPlay();
      state.segment = null; state.region = null; state.category = null; state.sub = null; state.month = null; state.measure = 'Sales';
      state.year = data.years[data.years.length - 1];
      render();
    });
    ctr.appendChild(reset);
    root.appendChild(ctr);

    // ===== Hero + KPIs =====
    var heroRow = el('div', 'hero-row');
    var hero = el('section', 'card hero');
    hero.appendChild(el('div', 'k-label', per + ' ' + MEASURES[m]));
    var big = el('div', 'big');
    hero.appendChild(big);
    countUp(big, curV, money, 900);
    var pill = el('div', 'pill ' + (yoy === null ? '' : yoy >= 0 ? 'up' : 'down'),
      yoy === null ? 'No prior year' : (yoy >= 0 ? '▲ ' : '▼ ') + pct(yoy) + ' vs ' + py + (ytd ? ' (same period)' : ''));
    hero.appendChild(pill);
    hero.appendChild(yearBars(m));
    heroRow.appendChild(hero);

    var cs = sum(cur, 'Sales'), ps = sum(prev, 'Sales');
    var cp = sum(cur, 'Profit'), pp = sum(prev, 'Profit');
    var cr = cs ? cp / cs : null, pr = ps ? pp / ps : null;
    var co = countOrders(cur), po = countOrders(prev);
    var other = m === 'Sales'
      ? kpi('Profit', cp, money, hasPrior && pp ? (cp - pp) / Math.abs(pp) : null)
      : kpi('Sales', cs, money, hasPrior && ps ? (cs - ps) / ps : null);
    heroRow.appendChild(other);
    heroRow.appendChild(kpi('Profit Ratio', cr === null ? 0 : cr * 100, function (v) { return v.toFixed(1) + '%'; },
      hasPrior && cr !== null && pr !== null ? (cr - pr) : null, true));
    heroRow.appendChild(kpi('Orders', co, function (v) { return Math.round(v).toLocaleString(); },
      hasPrior && po ? (co - po) / po : null));
    root.appendChild(heroRow);

    // ===== Trend + Region =====
    var grid = el('div', 'grid');
    var cmpTxt = y + ' (solid) vs ' + (hasPrior ? py + ' (dashed)' : 'no prior year') + (ytd ? ' · through ' + asOf().replace(/, \d{4} PT$/, '') : '');
    var dailyView = state.month && hasDay;
    var p1 = dailyView
      ? panel('Daily ' + MEASURES[m] + ' — ' + MON[state.month - 1], cmpTxt + ' · same month, day by day')
      : panel('Monthly ' + MEASURES[m] + ' Trend', cmpTxt + (hasDay ? ' · click a month to see daily' : ''));
    if (dailyView) {
      var back = el('button', 'back', '← Back to monthly');
      back.addEventListener('click', function () { state.month = null; render(); });
      p1.insertBefore(back, p1.firstChild);
    }
    grid.appendChild(p1);
    var regs = groupSum(filt(data.detail, y, { ignoreRegion: true }), 'Region').sort(function (a, b) { return b[m] - a[m]; });
    var p2 = panel('Region Ranking', 'Click a region to filter');
    grid.appendChild(p2);
    root.appendChild(grid);

    var p3 = prodMode
      ? panel(state.sub + ': Profit by Product', 'Top 10 and bottom 10 products · right = profit, left = loss')
      : panel('Who Makes Money, Who Loses It', 'Profit by sub-category · right = profit, left = loss' + (hasProd ? ' · click to see products' : ''));
    if (prodMode) {
      var back3 = el('button', 'back', '← Back to sub-categories');
      back3.addEventListener('click', function () { selectSub(null); });
      p3.insertBefore(back3, p3.firstChild);
    }
    p3.classList.add('wide');
    root.appendChild(p3);

    var foot = el('footer', 'foot');
    foot.appendChild(el('span', null, 'Data: Tableau sample data “Sample - Superstore” (static snapshot) · Page opened ' + loadedPT()));
    if (data.failures && data.failures.length) {
      var diag = el('div', 'diag', 'Fallback used. Failed: ' + data.failures.join(' | '));
      root.appendChild(diag);
    }
    root.appendChild(foot);

    tip = el('div', 'tip');
    root.appendChild(tip);

    // Draw charts after layout so we know real widths.
    if (dailyView) {
      var nd = new Date(y, state.month, 0).getDate();
      if (ytd && state.month === CUR_M) { nd = Math.min(nd, CUR_D); }
      var dc = daily(filt(data.daily, y), m, nd), dp = daily(hasPrior ? filt(data.daily, py) : [], m, nd);
      var dl = []; for (var di = 1; di <= nd; di++) { dl.push(String(di)); }
      p1.appendChild(areaChart(dc, dp, hasPrior, dl, function (i) { return MON[state.month - 1] + ' ' + (i + 1); },
        inner(p1), y, py, null, function (i) { return (i % 5 === 0 || i === nd - 1); }));
    } else {
      var nm = ytd ? CUR_M : 12;
      var ml12 = MON.slice(0, nm);
      p1.appendChild(areaChart(monthly(cur, m).slice(0, nm), monthly(prev, m).slice(0, nm), prev.length > 0, ml12,
        function (i) { return MON[i] + (ytd && i + 1 === CUR_M ? ' (to ' + CUR_D + ')' : ''); },
        inner(p1), y, py, hasDay ? function (i) { state.month = i + 1; render(); } : null, null));
    }
    p2.appendChild(regionChart(regs, m, inner(p2)));
    if (prodMode) {
      var prods = groupSum(prodCur, 'Prod').sort(function (a, b) { return b.Profit - a.Profit; });
      if (prods.length > 20) { prods = prods.slice(0, 10).concat(prods.slice(prods.length - 10)); }
      p3.appendChild(prods.length ? lossChart(prods, inner(p3), { lab: 230, maxLabel: 30 }) : el('p', 'p-sub', 'No sales for this selection'));
    } else {
      p3.appendChild(lossChart(groupSum(cur, 'Sub'), inner(p3), { lab: 104, onClick: function (d) { selectSub(d.key); } }));
    }

    requestAnimationFrame(function () {
      requestAnimationFrame(function () { root.classList.add('go'); });
    });
  }

  function inner(p) { return Math.max(p.clientWidth - 36, 260); }

  function chipGroup(label, values, selected, onPick) {
    var g = el('div', 'chips');
    g.appendChild(el('span', 'chips-label', label));
    values.forEach(function (v) {
      var b = el('button', 'chip' + (selected === v ? ' on' : ''), v);
      b.addEventListener('click', function () { onPick(selected === v ? null : v); });
      g.appendChild(b);
    });
    return g;
  }

  function kpi(label, value, fmt, delta, isPoints) {
    var k = el('section', 'card kpi');
    k.appendChild(el('div', 'k-label', label));
    var v = el('div', 'k-value');
    k.appendChild(v);
    countUp(v, value, fmt, 900);
    var txt;
    if (delta === null || !isFinite(delta)) { txt = 'vs PY —'; }
    else if (isPoints) { txt = (delta >= 0 ? '▲ +' : '▼ ') + (delta * 100).toFixed(1) + 'pt'; }
    else { txt = (delta >= 0 ? '▲ ' : '▼ ') + pct(delta); }
    k.appendChild(el('div', 'k-delta ' + (delta === null ? '' : delta >= 0 ? 'up' : 'down'), txt));
    return k;
  }

  function panel(title, sub) {
    var p = el('section', 'card panel');
    p.appendChild(el('h2', null, title));
    if (sub) { p.appendChild(el('div', 'p-sub', sub)); }
    return p;
  }

  function niceMax(v) {
    if (v <= 0) { return 0; }
    var e = Math.pow(10, Math.floor(Math.log10(v))), n = v / e;
    return (n <= 1 ? 1 : n <= 1.5 ? 1.5 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 3 ? 3 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 6 ? 6 : n <= 8 ? 8 : 10) * e;
  }

  // mini year bars inside hero (clickable)
  function yearBars(m) {
    var vals = data.years.map(function (yr) { return sum(filt(data.detail, yr), m); });
    var W = 260, H = 64, bw = W / vals.length;
    var mx = Math.max.apply(null, vals.map(Math.abs).concat([1]));
    var s = svg('svg', { width: W, height: H + 16, viewBox: '0 0 ' + W + ' ' + (H + 16), class: 'yearbars' });
    vals.forEach(function (v, i) {
      var h = Math.max(Math.abs(v) / mx * H, 2);
      var on = data.years[i] === state.year;
      var g = svg('g', { class: 'clickable' });
      g.appendChild(svg('rect', { x: i * bw + 6, y: H - h, width: bw - 12, height: h, rx: 3,
        fill: v < 0 ? C.loss : on ? C.accent : C.dim2, class: 'grow-y' }));
      g.appendChild(svg('text', { x: i * bw + bw / 2, y: H + 13, 'text-anchor': 'middle', class: on ? 'ax on' : 'ax' }, String(data.years[i])));
      g.addEventListener('click', function () { stopPlay(); state.year = data.years[i]; render(); });
      s.appendChild(g);
    });
    return s;
  }

  // Generic area/line chart. cm/pm: arrays (current/prior), labels: x labels,
  // tipLabel(i): tooltip header, onPick(i): click handler (null = none), showTick(i): which x labels to draw.
  function areaChart(cm, pm, hasPrev, labels, tipLabel, W, y, py, onPick, showTick) {
    var n = cm.length;
    var H = 260, ml = 52, mr = 16, mt = 16, mb = 26;
    var all = cm.concat(hasPrev ? pm : []);
    var mx = niceMax(Math.max.apply(null, all.concat([0])));
    var mn = Math.min.apply(null, all.concat([0]));
    mn = mn < 0 ? -niceMax(-mn) : 0;
    if (mx === mn) { mx = mn + 1; }
    var iw = W - ml - mr, ih = H - mt - mb;
    var sx = function (i) { return ml + (n > 1 ? i * iw / (n - 1) : iw / 2); };
    var sy = function (v) { return mt + (mx - v) / (mx - mn) * ih; };
    var s = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H });
    var gid = 'g' + (++uid), glow = 'f' + uid;
    var defs = svg('defs');
    var lg = svg('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
    lg.appendChild(svg('stop', { offset: '0%', 'stop-color': C.accent, 'stop-opacity': 0.45 }));
    lg.appendChild(svg('stop', { offset: '100%', 'stop-color': C.accent, 'stop-opacity': 0 }));
    defs.appendChild(lg);
    var f = svg('filter', { id: glow, x: '-20%', y: '-20%', width: '140%', height: '140%' });
    f.appendChild(svg('feGaussianBlur', { stdDeviation: 4, result: 'b' }));
    var mg = svg('feMerge');
    mg.appendChild(svg('feMergeNode', { in: 'b' }));
    mg.appendChild(svg('feMergeNode', { in: 'SourceGraphic' }));
    f.appendChild(mg);
    defs.appendChild(f);
    s.appendChild(defs);

    for (var t = 0; t <= 4; t++) {
      var v = mn + (mx - mn) * t / 4;
      s.appendChild(svg('line', { x1: ml, x2: W - mr, y1: sy(v), y2: sy(v), stroke: C.grid }));
      s.appendChild(svg('text', { x: ml - 8, y: sy(v) + 4, 'text-anchor': 'end', class: 'ax' }, money(v)));
    }
    for (var i = 0; i < n; i++) {
      if (!showTick || showTick(i)) {
        s.appendChild(svg('text', { x: sx(i), y: H - 6, 'text-anchor': 'middle', class: 'ax' }, labels[i]));
      }
    }
    var line = cm.map(function (v, i) { return (i ? 'L' : 'M') + sx(i).toFixed(1) + ',' + sy(v).toFixed(1); }).join('');
    var base = sy(Math.max(mn, 0));
    s.appendChild(svg('path', { d: line + 'L' + sx(n - 1) + ',' + base + 'L' + sx(0) + ',' + base + 'Z', fill: 'url(#' + gid + ')', class: 'fade' }));
    if (hasPrev) {
      var pl = pm.map(function (v, i) { return (i ? 'L' : 'M') + sx(i).toFixed(1) + ',' + sy(v).toFixed(1); }).join('');
      s.appendChild(svg('path', { d: pl, fill: 'none', stroke: C.dim2, 'stroke-width': 2, 'stroke-dasharray': '5 5' }));
    }
    s.appendChild(svg('path', { d: line, fill: 'none', stroke: C.accent, 'stroke-width': n > 20 ? 2.5 : 3, 'stroke-linejoin': 'round',
      filter: 'url(#' + glow + ')', class: 'draw', pathLength: 1 }));
    if (onPick) {
      cm.forEach(function (v, i) { s.appendChild(svg('circle', { cx: sx(i), cy: sy(v), r: 4, fill: '#0b1120', stroke: C.accent, 'stroke-width': 2 })); });
    }
    var pk = cm.indexOf(Math.max.apply(null, cm));
    s.appendChild(svg('circle', { cx: sx(pk), cy: sy(cm[pk]), r: 6, fill: C.accent, class: 'pulse' }));
    var lx = Math.min(Math.max(sx(pk), ml + 50), W - mr - 50);
    s.appendChild(svg('text', { x: lx, y: Math.max(sy(cm[pk]) - 12, 12), 'text-anchor': 'middle', class: 'callout' },
      'Peak ' + tipLabel(pk) + ' ' + money(cm[pk])));

    var hover = svg('line', { x1: 0, x2: 0, y1: mt, y2: mt + ih, stroke: 'rgba(56,189,248,0.5)', 'stroke-dasharray': '3 3', visibility: 'hidden' });
    s.appendChild(hover);
    var step = n > 1 ? iw / (n - 1) : iw;
    cm.forEach(function (v, i) {
      var hit = svg('rect', { x: sx(i) - step / 2, y: mt, width: step, height: ih, fill: 'transparent', class: onPick ? 'clickable' : '' });
      hit.addEventListener('mousemove', function (e) {
        hover.setAttribute('x1', sx(i)); hover.setAttribute('x2', sx(i)); hover.setAttribute('visibility', 'visible');
        var lines = [tipLabel(i), y + ': ' + money(v)];
        if (hasPrev) {
          lines.push(py + ': ' + money(pm[i]));
          if (pm[i]) { lines.push('YoY: ' + pct((v - pm[i]) / Math.abs(pm[i]))); }
        }
        if (onPick) { lines.push('Click for daily view →'); }
        showTip(e, lines);
      });
      hit.addEventListener('mouseleave', function () { hover.setAttribute('visibility', 'hidden'); hideTip(); });
      if (onPick) { hit.addEventListener('click', function () { onPick(i); }); }
      s.appendChild(hit);
    });
    return s;
  }

  function regionChart(regs, m, W) {
    var rowH = 52, H = regs.length * rowH;
    var mx = Math.max.apply(null, regs.map(function (d) { return Math.abs(d[m]); }).concat([1]));
    var s = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H });
    regs.forEach(function (d, i) {
      var y0 = i * rowH, v = d[m];
      var on = !state.region || state.region === d.key;
      var color = v < 0 ? C.loss : on ? (i === 0 ? C.accent : C.accent2) : C.dim;
      var g = svg('g', { class: 'clickable' });
      g.appendChild(svg('text', { x: 0, y: y0 + 18, class: 'rank' }, '#' + (i + 1)));
      g.appendChild(svg('text', { x: 30, y: y0 + 18, class: on ? 'cat' : 'cat dimmed' }, d.key));
      g.appendChild(svg('text', { x: W, y: y0 + 18, 'text-anchor': 'end', class: 'val' }, money(v)));
      g.appendChild(svg('rect', { x: 0, y: y0 + 26, width: W, height: 12, rx: 6, fill: 'rgba(148,163,184,0.10)' }));
      g.appendChild(svg('rect', { x: 0, y: y0 + 26, width: Math.max(Math.abs(v) / mx * W, 4), height: 12, rx: 6,
        fill: color, class: 'grow-x', style: 'transition-delay:' + (i * 90) + 'ms' }));
      g.appendChild(svg('rect', { x: 0, y: y0, width: W, height: rowH, fill: 'transparent' }));
      g.addEventListener('mousemove', function (e) {
        showTip(e, [d.key, 'Sales: ' + money(d.Sales), 'Profit: ' + money(d.Profit),
          'Profit Ratio: ' + (d.Sales ? (d.Profit / d.Sales * 100).toFixed(1) + '%' : '—')]);
      });
      g.addEventListener('mouseleave', hideTip);
      g.addEventListener('click', function () { state.region = state.region === d.key ? null : d.key; render(); });
      s.appendChild(g);
    });
    return s;
  }

  // Diverging profit bars: losses left (orange), profits right (blue)
  function selectSub(v) {
    state.sub = v;
    if (v && data.subCat[v]) { state.category = data.subCat[v]; }
    render();
  }

  function lossChart(subs, W, opts) {
    opts = opts || {};
    subs.sort(function (a, b) { return b.Profit - a.Profit; });
    var rowH = 24, mt = 4, H = mt + subs.length * rowH + 4;
    var lab = opts.lab || 104, mid = lab + (W - lab) / 2, half = (W - lab) / 2 - 56;
    var mx = Math.max.apply(null, subs.map(function (d) { return Math.abs(d.Profit); }).concat([1]));
    var s = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H });
    subs.forEach(function (d, i) {
      var y0 = mt + i * rowH, v = d.Profit, w = Math.max(Math.abs(v) / mx * half, 2);
      var g = svg('g', { class: opts.onClick ? 'clickable' : '' });
      var name = opts.maxLabel && d.key.length > opts.maxLabel ? d.key.slice(0, opts.maxLabel - 1) + '…' : d.key;
      g.appendChild(svg('text', { x: lab - 8, y: y0 + rowH / 2 + 4, 'text-anchor': 'end', class: v < 0 ? 'cat loss' : 'cat' }, name));
      g.appendChild(svg('rect', { x: v >= 0 ? mid : mid - w, y: y0 + 5, width: w, height: rowH - 10, rx: 3,
        fill: v < 0 ? C.loss : C.accent, 'fill-opacity': v < 0 ? 1 : 0.8,
        class: v >= 0 ? 'grow-x' : 'grow-x-r', style: 'transition-delay:' + (i * 35) + 'ms' }));
      g.appendChild(svg('text', { x: v >= 0 ? mid + w + 6 : mid - w - 6, y: y0 + rowH / 2 + 4,
        'text-anchor': v >= 0 ? 'start' : 'end', class: v < 0 ? 'val loss' : 'val' }, money(v)));
      g.appendChild(svg('rect', { x: 0, y: y0, width: W, height: rowH, fill: 'transparent' }));
      g.addEventListener('mousemove', function (e) {
        showTip(e, [d.key, 'Profit: ' + money(d.Profit), 'Sales: ' + money(d.Sales),
          'Profit Ratio: ' + (d.Sales ? (d.Profit / d.Sales * 100).toFixed(1) + '%' : '—')]);
      });
      g.addEventListener('mouseleave', hideTip);
      if (opts.onClick) { g.addEventListener('click', function () { hideTip(); opts.onClick(d); }); }
      s.appendChild(g);
    });
    s.appendChild(svg('line', { x1: mid, x2: mid, y1: 0, y2: H, stroke: C.dim2 }));
    return s;
  }

  // ---------- boot ----------
  function boot() {
    if (!root) { return; }
    loadData().then(function () {
      if (!data.detail.length) { renderError('no rows in data/superstore.js'); return; }
      render();
      var t = null;
      window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(render, 200); });
      // Roll over at 00:00 PT while the page stays open: the newly finished day enters the YTD.
      setInterval(function () {
        var prevDay = TODAY.day, prevYear = CUR_Y;
        computeCutoff();
        if (TODAY.day !== prevDay) {
          if (state.year === prevYear && data.years.indexOf(CUR_Y) >= 0) { state.year = CUR_Y; }
          render();
        }
      }, 60000);
    }).catch(function (err) {
      renderError((err && err.message) || String(err));
    });
  }

  boot();
})();
