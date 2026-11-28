(function () {
  'use strict';

  var root = document.getElementById('app');
  var DS_CAPTION = 'Super Store Japan';
  // Static web build of the Tableau Data App "割引率シミュレーター" for embedding in Tableau Public.
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var state = {
    cap: 0.2,          // discount-rate cap (0-1)
    region: 'ALL',
    selectedPref: null,
    rows: [],
    loadedAt: null,
    seq: 0
  };

  // ---------- helpers ----------
  function extractData(result) {
    return result && Array.isArray(result.data) ? result.data : [];
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
  }

  function svg(tag, attrs) {
    var e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function pick(row, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (row[keys[i]] !== undefined) { return row[keys[i]]; }
    }
    return undefined;
  }

  function yen(v) {
    var sign = v < 0 ? '-' : '';
    var a = Math.abs(v);
    if (a >= 100000000) { return sign + '¥' + (a / 100000000).toFixed(2) + '億'; }
    if (a >= 10000) { return sign + '¥' + Math.round(a / 10000).toLocaleString('ja-JP') + '万'; }
    return sign + '¥' + Math.round(a).toLocaleString('ja-JP');
  }

  function signedYen(v) { return (v >= 0 ? '+' : '') + yen(v); }

  function pct(v) { return (v * 100).toFixed(1) + '%'; }

  function renderError(msg) {
    root.textContent = '';
    root.appendChild(el('p', 'error', 'データを読み込めませんでした: ' + msg));
  }

  // ---------- simulation (static build: data from ./data.json) ----------
  // data.json holds one row per 地域×都道府県×カテゴリ×割引率 with SUM(売上), SUM(利益) and
  // SUM(定価売上 = 売上 / (1 - 割引率)). Because the discount rate is constant within a row, re-pricing
  // every line above the cap is exact: uplift = 定価売上 × (割引率 − 上限).
  var DATA_URL = './data.json';
  var raw = [];

  function simulate(cap) {
    var map = {};
    raw.forEach(function (r) {
      var key = r.region + '|' + r.pref + '|' + r.cat;
      var m = map[key];
      if (!m) { m = map[key] = { region: r.region, pref: r.pref, cat: r.cat, sales: 0, profit: 0, uplift: 0, affected: 0 }; }
      m.sales += r.sales;
      m.profit += r.profit;
      if (r.d > cap + 1e-9) {
        m.uplift += r.list * (r.d - cap);
        m.affected += r.sales;
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function runQuery() {
    state.rows = simulate(state.cap);
    render();
    return Promise.resolve();
  }

  // ---------- aggregation ----------
  function filtered() {
    if (state.region === 'ALL') { return state.rows; }
    return state.rows.filter(function (r) { return r.region === state.region; });
  }

  function sum(rows) {
    var t = { sales: 0, profit: 0, uplift: 0, affected: 0 };
    rows.forEach(function (r) {
      t.sales += r.sales; t.profit += r.profit; t.uplift += r.uplift; t.affected += r.affected;
    });
    t.simSales = t.sales + t.uplift;
    t.simProfit = t.profit + t.uplift;
    t.margin = t.sales ? t.profit / t.sales : 0;
    t.simMargin = t.simSales ? t.simProfit / t.simSales : 0;
    return t;
  }

  function byPref(rows) {
    var map = {};
    rows.forEach(function (r) {
      if (!map[r.pref]) { map[r.pref] = { pref: r.pref, region: r.region, rows: [] }; }
      map[r.pref].rows.push(r);
    });
    return Object.keys(map).map(function (k) {
      var t = sum(map[k].rows);
      t.pref = k; t.region = map[k].region; t.rows = map[k].rows;
      return t;
    }).sort(function (a, b) { return b.uplift - a.uplift; });
  }

  // ---------- layout ----------
  var ui = {};

  function setStatus(text) { if (ui.status) { ui.status.textContent = text; } }

  function buildShell(regions) {
    root.textContent = '';
    var header = el('header', 'hdr');
    ui.headline = el('h1', 'headline', '');
    ui.sub = el('p', 'sub', '');
    header.appendChild(ui.headline);
    header.appendChild(ui.sub);
    root.appendChild(header);

    var controls = el('div', 'controls');
    var capWrap = el('label', 'ctrl');
    capWrap.appendChild(el('span', 'ctrl-label', '割引率の上限'));
    ui.slider = document.createElement('input');
    ui.slider.type = 'range'; ui.slider.min = '0'; ui.slider.max = '50'; ui.slider.step = '5';
    ui.slider.value = String(Math.round(state.cap * 100));
    ui.capValue = el('strong', 'cap-value', pct(state.cap));
    capWrap.appendChild(ui.slider);
    capWrap.appendChild(ui.capValue);
    controls.appendChild(capWrap);

    var regWrap = el('label', 'ctrl');
    regWrap.appendChild(el('span', 'ctrl-label', '地域'));
    ui.region = document.createElement('select');
    var optAll = el('option', null, '全国');
    optAll.value = 'ALL';
    ui.region.appendChild(optAll);
    regions.forEach(function (r) {
      var o = el('option', null, r); o.value = r; ui.region.appendChild(o);
    });
    regWrap.appendChild(ui.region);
    controls.appendChild(regWrap);
    ui.status = el('span', 'status', '');
    controls.appendChild(ui.status);
    root.appendChild(controls);

    ui.kpis = el('section', 'kpis');
    root.appendChild(ui.kpis);

    var main = el('section', 'main');
    var chartCard = el('div', 'card chart-card');
    chartCard.appendChild(el('h2', null, '都道府県別：上限を設けた場合の利益（改善額の大きい順）'));
    var legend = el('p', 'legend');
    var l1 = el('span', 'sw sw-now', ''); var l2 = el('span', 'sw sw-sim', '');
    legend.appendChild(l1); legend.appendChild(document.createTextNode(' 現状の利益　'));
    legend.appendChild(l2); legend.appendChild(document.createTextNode(' 試算後の利益　（クリックで内訳）'));
    chartCard.appendChild(legend);
    ui.chart = el('div', 'chart');
    chartCard.appendChild(ui.chart);
    main.appendChild(chartCard);

    ui.detail = el('div', 'card detail-card');
    main.appendChild(ui.detail);
    root.appendChild(main);

    ui.foot = el('p', 'foot', '');
    root.appendChild(ui.foot);

    var timer = null;
    ui.slider.addEventListener('input', function () {
      state.cap = Number(ui.slider.value) / 100;
      ui.capValue.textContent = pct(state.cap);
      clearTimeout(timer);
      timer = setTimeout(function () {
        runQuery().catch(function (e) { renderError(e && e.message ? e.message : String(e)); });
      }, 250);
    });
    ui.region.addEventListener('change', function () {
      state.region = ui.region.value;
      state.selectedPref = null;
      render();
    });
  }

  function kpi(label, value, note, accent) {
    var c = el('div', 'kpi' + (accent ? ' kpi-accent' : ''));
    c.appendChild(el('div', 'kpi-label', label));
    c.appendChild(el('div', 'kpi-value', value));
    if (note) { c.appendChild(el('div', 'kpi-note', note)); }
    return c;
  }

  function render() {
    var rows = filtered();
    var t = sum(rows);
    var scope = state.region === 'ALL' ? '全国' : state.region;

    ui.headline.textContent = scope + 'で割引率の上限を ' + pct(state.cap) + ' にすると、利益は ' +
      signedYen(t.uplift) + '（利益率 ' + pct(t.margin) + ' → ' + pct(t.simMargin) + '）';
    ui.sub.textContent = '上限を超えていた明細は売上全体の ' + pct(t.sales ? t.affected / t.sales : 0) +
      '。販売数量は変わらない前提の単純試算です。';
    setStatus('');

    ui.kpis.textContent = '';
    ui.kpis.appendChild(kpi('現状の利益', yen(t.profit), '利益率 ' + pct(t.margin)));
    ui.kpis.appendChild(kpi('試算後の利益', yen(t.simProfit), '利益率 ' + pct(t.simMargin), true));
    ui.kpis.appendChild(kpi('改善額', signedYen(t.uplift), t.profit ? '現状比 ' + signedPct(t.uplift / Math.abs(t.profit)) : ''));
    ui.kpis.appendChild(kpi('上限超えの売上', yen(t.affected), '売上全体の ' + pct(t.sales ? t.affected / t.sales : 0)));

    var prefs = byPref(rows);
    if (state.selectedPref && !prefs.some(function (p) { return p.pref === state.selectedPref; })) {
      state.selectedPref = null;
    }
    if (!state.selectedPref && prefs.length) { state.selectedPref = prefs[0].pref; }
    drawChart(prefs);
    drawDetail(prefs);

    ui.foot.textContent = 'データ: ' + DS_CAPTION + '（静的スナップショット） ・ 書き出し: ' +
      (state.loadedAt ? state.loadedAt.toLocaleString('ja-JP') : '-') +
      ' ・ 定価 = 売上 ÷ (1 − 割引率) として、上限を超える割引分を利益に加算';
  }

  function signedPct(v) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; }

  function drawChart(prefs) {
    ui.chart.textContent = '';
    if (!prefs.length) { ui.chart.appendChild(el('p', null, 'データがありません')); return; }
    var rowH = 22, labelW = 84, valueW = 96, padTop = 22;
    var width = Math.max(320, ui.chart.clientWidth || 640);
    var plotW = width - labelW - valueW - 10;
    var height = padTop + prefs.length * rowH + 6;

    var lo = 0, hi = 0;
    prefs.forEach(function (p) {
      lo = Math.min(lo, p.profit, p.simProfit);
      hi = Math.max(hi, p.profit, p.simProfit);
    });
    if (hi === lo) { hi = lo + 1; }
    var x = function (v) { return labelW + (v - lo) / (hi - lo) * plotW; };

    var s = svg('svg', { width: width, height: height, role: 'img' });
    // zero line + axis caption
    s.appendChild(svg('line', { x1: x(0), x2: x(0), y1: padTop - 6, y2: height, stroke: '#777', 'stroke-width': 1 }));
    var zl = svg('text', { x: x(0), y: 12, 'text-anchor': 'middle', class: 'axis' });
    zl.textContent = '¥0'; s.appendChild(zl);
    var hl = svg('text', { x: x(hi), y: 12, 'text-anchor': 'end', class: 'axis' });
    hl.textContent = yen(hi); s.appendChild(hl);

    prefs.forEach(function (p, i) {
      var y = padTop + i * rowH;
      var g = svg('g', { class: 'row' + (p.pref === state.selectedPref ? ' selected' : ''), tabindex: '0' });
      g.appendChild(svg('rect', { x: 0, y: y, width: width, height: rowH, class: 'hit' }));
      var lab = svg('text', { x: labelW - 8, y: y + rowH / 2 + 4, 'text-anchor': 'end', class: 'lab' });
      lab.textContent = p.pref; g.appendChild(lab);

      // simulated (accent, behind) and current (grey, in front, thinner)
      var sx0 = Math.min(x(0), x(p.simProfit)), sx1 = Math.max(x(0), x(p.simProfit));
      g.appendChild(svg('rect', { x: sx0, y: y + 3, width: Math.max(1, sx1 - sx0), height: rowH - 6, class: 'bar-sim' }));
      var cx0 = Math.min(x(0), x(p.profit)), cx1 = Math.max(x(0), x(p.profit));
      g.appendChild(svg('rect', { x: cx0, y: y + 7, width: Math.max(1, cx1 - cx0), height: rowH - 14, class: 'bar-now' + (p.profit < 0 ? ' neg' : '') }));

      var val = svg('text', { x: width - 4, y: y + rowH / 2 + 4, 'text-anchor': 'end', class: 'val' });
      val.textContent = signedYen(p.uplift); g.appendChild(val);

      var tip = svg('title', {});
      tip.textContent = p.pref + '（' + p.region + '）\n現状の利益 ' + yen(p.profit) + '（' + pct(p.margin) + '）\n試算後 ' +
        yen(p.simProfit) + '（' + pct(p.simMargin) + '）\n改善額 ' + signedYen(p.uplift);
      g.appendChild(tip);

      var choose = function () { state.selectedPref = p.pref; drawChart(prefs); drawDetail(prefs); };
      g.addEventListener('click', choose);
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { choose(); } });
      s.appendChild(g);
    });
    ui.chart.appendChild(s);
  }

  function drawDetail(prefs) {
    ui.detail.textContent = '';
    var p = null;
    prefs.forEach(function (q) { if (q.pref === state.selectedPref) { p = q; } });
    if (!p) { return; }
    ui.detail.appendChild(el('h2', null, p.pref + ' の内訳（' + p.region + '）'));
    ui.detail.appendChild(el('p', 'detail-lead', '改善額 ' + signedYen(p.uplift) + '・利益率 ' + pct(p.margin) + ' → ' + pct(p.simMargin)));

    var table = el('table', 'tbl');
    var thead = el('thead'); var hr = el('tr');
    ['カテゴリ', '売上', '現状の利益', '試算後の利益', '改善額'].forEach(function (h) { hr.appendChild(el('th', null, h)); });
    thead.appendChild(hr); table.appendChild(thead);
    var tbody = el('tbody');
    p.rows.slice().sort(function (a, b) { return b.uplift - a.uplift; }).forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', null, r.cat));
      tr.appendChild(el('td', 'n', yen(r.sales)));
      tr.appendChild(el('td', 'n' + (r.profit < 0 ? ' neg-text' : ''), yen(r.profit)));
      tr.appendChild(el('td', 'n', yen(r.profit + r.uplift)));
      tr.appendChild(el('td', 'n strong', signedYen(r.uplift)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    ui.detail.appendChild(table);
    ui.detail.appendChild(el('p', 'hint', 'カテゴリ別に見ると、どこで値引きが利益を削っているかが分かります。'));
  }

  // ---------- boot ----------
  function boot() {
    if (!root) { return; }
    root.textContent = '';
    root.appendChild(el('p', 'loading', '読み込み中…'));
    fetch(DATA_URL).then(function (res) {
      if (!res.ok) { throw new Error('HTTP ' + res.status + ' while loading ' + DATA_URL); }
      return res.json();
    }).then(function (json) {
      var c = json.cols;
      raw = json.rows.map(function (a) {
        var o = {}; c.forEach(function (name, i) { o[name] = a[i]; }); return o;
      });
      state.loadedAt = json.meta && json.meta.exportedAt ? new Date(json.meta.exportedAt) : null;
      state.rows = simulate(state.cap);
      var regions = [];
      state.rows.forEach(function (r) { if (regions.indexOf(r.region) < 0) { regions.push(r.region); } });
      regions.sort();
      buildShell(regions);
      render();
      window.addEventListener('resize', function () { render(); });
    }).catch(function (err) {
      renderError((err && err.message) || String(err));
    });
  }

  boot();
})();
