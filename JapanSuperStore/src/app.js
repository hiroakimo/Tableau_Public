(function () {
  'use strict';

  var root = document.getElementById('app');
  // 静的版（Tableau Public 埋め込み用）: Tableau Cloud の Data App を、./data.json のスナップショットで動くようにしたもの
  var DATA_URL = './data.json';
  var raw = [];          // { year, region, cat, sub, sales, profit }
  var exportedAt = null;

  // ---- 設定 -------------------------------------------------------------
  var DATASOURCE_NAME = 'Sample - Japan Superstore';
  var F_DATE = 'オーダー日';
  var F_SALES = '売上';
  var F_PROFIT = '利益';
  var F_CATEGORY = 'カテゴリ';
  var F_SUBCATEGORY = 'サブカテゴリ';

  // App 内タブの設定（Tableau のシートタブに頼らず、App 自身で切り替える）
  var SHEET_CATEGORY = {
    key: 'cat', tab: 'カテゴリ別',
    dim: { field: 'カテゴリ', label: 'カテゴリ', title: 'カテゴリ別売上', barH: 28 },
    subFilter: false
  };
  var SHEET_REGION = {
    key: 'region', tab: '地域別',
    dim: { field: '地域', label: '地域', title: '地域別売上', barH: 24 },
    subFilter: true   // サブカテゴリの複数選択フィルター
  };
  var VIEWS = [SHEET_CATEGORY, SHEET_REGION];

  var ACCENT = '#2563eb';   // 注目項目
  var NEUTRAL = '#a3a3a3';  // その他
  var PRIOR = '#262626';    // 前年マーカー

  var state = {
    sheet: SHEET_CATEGORY,
    rows: [],          // 表示中タブの { year, dim, sales, profit }（絞り込みは Tableau 側で適用済み）
    cache: {},         // タブ key -> rows
    loading: false,
    reqId: 0,
    years: [],
    year: null,
    subGroups: [],     // [{ cat, subs: [..] }]
    selected: {}       // サブカテゴリ名 -> true（空なら全件）
  };

  function extractData(result) {
    return result && Array.isArray(result.data) ? result.data : [];
  }

  // 列名は "SUM(売上)" / "YEAR(オーダー日)" などで返るので、名前を含むキーを探す。
  // 「カテゴリ」は「サブカテゴリ」にも含まれるので、完全一致を優先し、除外名を指定できるようにする
  function pickKey(row, name, exclude) {
    var keys = Object.keys(row || {});
    for (var i = 0; i < keys.length; i++) { if (keys[i] === name) { return keys[i]; } }
    for (var j = 0; j < keys.length; j++) {
      if (keys[j].indexOf(name) !== -1 && !(exclude && keys[j].indexOf(exclude) !== -1)) {
        return keys[j];
      }
    }
    return null;
  }

  function toNum(v) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  function toYear(v) {
    if (typeof v === 'number') { return Math.round(v); }
    var m = String(v).match(/(\d{4})/);
    return m ? parseInt(m[1], 10) : null;
  }

  // ---- 書式 -------------------------------------------------------------
  function fmtYen(v) {
    var a = Math.abs(v);
    var sign = v < 0 ? '-' : '';
    if (a >= 1e8) { return sign + '¥' + (a / 1e8).toFixed(2) + '億'; }
    if (a >= 1e4) { return sign + '¥' + Math.round(a / 1e4).toLocaleString('ja-JP') + '万'; }
    return sign + '¥' + Math.round(a).toLocaleString('ja-JP');
  }
  function fmtPct(v) { return (v * 100).toFixed(1) + '%'; }
  function fmtSignedPct(v) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; }
  function fmtSignedPt(v) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + 'pt'; }
  function fmtTime(d) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text != null) { e.textContent = text; }
    return e;
  }

  function renderError(msg) {
    root.textContent = '';
    root.appendChild(el('p', 'error', 'データを読み込めませんでした: ' + msg));
  }

  function margin(o) { return o && o.sales ? o.profit / o.sales : 0; }

  // ---- データ（静的版：ブラウザ内で集計） ---------------------------------
  function dimValue(view, r) { return view.dim.field === '地域' ? r.region : r.cat; }

  function buildSubGroups() {
    var groups = {};
    raw.forEach(function (r) { (groups[r.cat] || (groups[r.cat] = {}))[r.sub] = true; });
    state.subGroups = Object.keys(groups).sort().map(function (c) {
      return { cat: c, subs: Object.keys(groups[c]).sort() };
    });
  }

  // 年 × 切り口 に集計（地域別タブはサブカテゴリの選択で絞り込む）
  function queryLocal(view) {
    var sel = state.selected;
    var useSel = view.subFilter && Object.keys(sel).length > 0;
    var map = {};
    raw.forEach(function (r) {
      if (useSel && !sel[r.sub]) { return; }
      var key = r.year + '|' + dimValue(view, r);
      var o = map[key] || (map[key] = { year: r.year, dim: dimValue(view, r), sales: 0, profit: 0 });
      o.sales += r.sales; o.profit += r.profit;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function refresh() {
    var view = state.sheet;
    state.rows = queryLocal(view);
    if (!view.subFilter) { state.cache[view.key] = state.rows; }
    render();
    return Promise.resolve();
  }

  function selectedCount() { return Object.keys(state.selected).length; }

  // フィルター適用後に、年ごと・切り口ごとに集計
  function aggregate() {
    var byYear = {};
    state.rows.forEach(function (r) {
      var yr = byYear[r.year] || (byYear[r.year] = { sales: 0, profit: 0, items: {} });
      var o = yr.items[r.dim] || (yr.items[r.dim] = { sales: 0, profit: 0 });
      o.sales += r.sales; o.profit += r.profit;
      yr.sales += r.sales; yr.profit += r.profit;
    });
    return byYear;
  }

  function chartData(byYear, y) {
    var cur = byYear[y] ? byYear[y].items : {};
    var prev = byYear[y - 1] ? byYear[y - 1].items : null;
    var names = {};
    Object.keys(cur).forEach(function (n) { names[n] = true; });
    if (prev) { Object.keys(prev).forEach(function (n) { names[n] = true; }); }   // 今年ゼロでも前年があれば残す
    var items = Object.keys(names).map(function (name) {
      var c = cur[name] || { sales: 0, profit: 0 };
      var pc = prev && prev[name] ? prev[name] : null;
      return {
        name: name, sales: c.sales, profit: c.profit, margin: margin(c),
        prevSales: pc ? pc.sales : null,
        growth: pc && pc.sales ? (c.sales - pc.sales) / pc.sales : null
      };
    }).sort(function (a, b) { return b.sales - a.sales; });

    // 前年がある年は「伸び額トップ」、ない年は「売上トップ」
    var focus = items[0] || null;
    if (prev && items.length) {
      focus = items.reduce(function (best, it) {
        return (it.sales - (it.prevSales || 0)) > (best.sales - (best.prevSales || 0)) ? it : best;
      }, items[0]);
    }
    return { items: items, focus: focus, hasPrev: !!prev };
  }

  // ---- 描画 -------------------------------------------------------------
  function deltaNode(cur, prev, kind) {
    var box = el('div', 'kpi-delta');
    if (prev == null) {
      box.className += ' none';
      box.textContent = '前年データなし';
      return box;
    }
    var d, text;
    if (kind === 'pt') {
      d = cur - prev;
      text = '前年差 ' + fmtSignedPt(d);
    } else {
      d = prev !== 0 ? (cur - prev) / Math.abs(prev) : 0;
      text = '前年比 ' + fmtSignedPct(d);
    }
    var up = d >= 0;
    box.className += up ? ' up' : ' down';
    box.textContent = (up ? '▲ ' : '▼ ') + text;
    return box;
  }

  function renderTabs() {
    var nav = el('div', 'tabs');
    nav.setAttribute('role', 'tablist');
    VIEWS.forEach(function (v) {
      var on = v === state.sheet;
      var b = el('button', on ? 'tab active' : 'tab', v.tab);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (state.sheet === v) { return; }
        state.sheet = v;
        refresh();
      });
      nav.appendChild(b);
    });
    root.appendChild(nav);
  }

  function renderYearButtons() {
    var bar = el('div', 'years');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '年を選択');
    state.years.forEach(function (yy) {
      var b = el('button', yy === state.year ? 'year active' : 'year', yy + '年');
      b.type = 'button';
      b.setAttribute('aria-pressed', yy === state.year ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (state.year !== yy) { state.year = yy; render(); }
      });
      bar.appendChild(b);
    });
    root.appendChild(bar);
  }

  function renderSubFilter() {
    var box = el('div', 'subfilter');
    var head = el('div', 'subfilter-head');
    var n = selectedCount();
    head.appendChild(el('span', 'subfilter-title', 'サブカテゴリ'));
    head.appendChild(el('span', 'subfilter-status',
      (n ? n + '件を選択中' : 'すべて（未選択）') + (state.loading ? ' ・ 更新中…' : '')));
    if (n) {
      var clear = el('button', 'link', 'クリア');
      clear.type = 'button';
      clear.addEventListener('click', function () { state.selected = {}; refresh(); });
      head.appendChild(clear);
    }
    box.appendChild(head);

    state.subGroups.forEach(function (g) {
      var row = el('div', 'subfilter-row');
      var allOn = g.subs.every(function (s) { return state.selected[s]; });
      var catBtn = el('button', allOn ? 'cat-toggle on' : 'cat-toggle', g.cat);
      catBtn.type = 'button';
      catBtn.title = g.cat + ' のサブカテゴリをまとめて選択／解除';
      catBtn.setAttribute('aria-pressed', allOn ? 'true' : 'false');
      catBtn.addEventListener('click', function () {
        g.subs.forEach(function (s) {
          if (allOn) { delete state.selected[s]; } else { state.selected[s] = true; }
        });
        refresh();
      });
      row.appendChild(catBtn);

      g.subs.forEach(function (s) {
        var on = !!state.selected[s];
        var chip = el('button', on ? 'chip on' : 'chip', (on ? '✓ ' : '') + s);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        chip.addEventListener('click', function () {
          if (state.selected[s]) { delete state.selected[s]; } else { state.selected[s] = true; }
          refresh();
        });
        row.appendChild(chip);
      });
      box.appendChild(row);
    });
    root.appendChild(box);
  }

  function drawBarChart(dim, y, data) {
    var section = el('section', 'chart');
    var head = el('div', 'chart-head');
    head.appendChild(el('h2', null, dim.title + '（' + y + '年）'));
    if (data.hasPrev) {
      var lg = el('span', 'legend');
      lg.appendChild(el('span', 'legend-mark'));
      lg.appendChild(document.createTextNode('前年（' + (y - 1) + '年）'));
      head.appendChild(lg);
    }
    section.appendChild(head);
    root.appendChild(section);

    var items = data.items;
    if (!items.length) {
      section.appendChild(el('p', 'muted',
        state.loading ? '読み込み中…' : 'この条件に該当するデータがありません。'));
      return;
    }

    var NS = 'http://www.w3.org/2000/svg';
    var width = Math.max(360, (section.clientWidth || 640));
    var labelW = 90, valueW = 250, barH = dim.barH, gap = Math.round(barH * 0.55);
    var plotW = Math.max(60, width - labelW - valueW);
    var height = items.length * (barH + gap);
    var max = items.reduce(function (m, i) {
      return Math.max(m, i.sales, i.prevSales || 0);
    }, 0) || 1;

    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', y + '年の' + dim.title + 'の横棒グラフ');

    function svgText(x, yy, anchor, cls, txt) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', x);
      t.setAttribute('y', yy);
      if (anchor) { t.setAttribute('text-anchor', anchor); }
      t.setAttribute('dominant-baseline', 'middle');
      t.setAttribute('class', cls);
      t.textContent = txt;
      return t;
    }

    items.forEach(function (it, idx) {
      var top = idx * (barH + gap);
      var w = Math.max(1, (Math.max(0, it.sales) / max) * plotW);
      var isFocus = it === data.focus;

      svg.appendChild(svgText(labelW - 10, top + barH / 2, 'end', 'bar-label', it.name));

      var rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('x', labelW);
      rect.setAttribute('y', top);
      rect.setAttribute('width', w);
      rect.setAttribute('height', barH);
      rect.setAttribute('rx', 3);
      rect.setAttribute('fill', isFocus ? ACCENT : NEUTRAL);
      var title = document.createElementNS(NS, 'title');
      title.textContent = it.name + '：売上 ' + fmtYen(it.sales) +
        (it.prevSales != null ? '（前年 ' + fmtYen(it.prevSales) + '）' : '') +
        ' / 利益 ' + fmtYen(it.profit) + ' / 利益率 ' + fmtPct(it.margin);
      rect.appendChild(title);
      svg.appendChild(rect);

      var rightEdge = labelW + w;
      if (it.prevSales != null) {
        var px = labelW + (Math.max(0, it.prevSales) / max) * plotW;
        var tick = document.createElementNS(NS, 'line');
        tick.setAttribute('x1', px);
        tick.setAttribute('x2', px);
        tick.setAttribute('y1', top - 3);
        tick.setAttribute('y2', top + barH + 3);
        tick.setAttribute('stroke', PRIOR);
        tick.setAttribute('stroke-width', 2);
        svg.appendChild(tick);
        rightEdge = Math.max(rightEdge, px);
      }

      var label = fmtYen(it.sales) + '（' +
        (it.growth != null ? '前年比 ' + fmtSignedPct(it.growth) + '・' : '') +
        '利益率 ' + fmtPct(it.margin) + '）';
      var cls = isFocus ? 'bar-value strong' : 'bar-value';
      if (it.margin < 0) { cls += ' negative'; }
      svg.appendChild(svgText(rightEdge + 8, top + barH / 2, null, cls, label));
    });

    section.appendChild(svg);
  }

  function render() {
    var y = state.year;
    var dim = state.sheet.dim;
    var byYear = aggregate();
    var cur = byYear[y] || { sales: 0, profit: 0, items: {} };
    var prev = byYear[y - 1] || null;
    var data = chartData(byYear, y);

    root.textContent = '';
    renderTabs();
    renderYearButtons();
    if (state.sheet.subFilter) { renderSubFilter(); }

    // 見出し（結論を一文で）
    var scope = state.sheet.subFilter && selectedCount() ? '（選択サブカテゴリ）' : '';
    var headline;
    if (!data.focus) {
      headline = state.loading ? y + '年' + scope + '：読み込み中…' : y + '年' + scope + '：該当データなし';
    } else if (prev && prev.sales && !cur.sales) {
      headline = y + '年' + scope + 'は実績なし（前年 ' + fmtYen(prev.sales) + '）';
    } else if (prev && prev.sales) {
      headline = y + '年' + scope + 'の売上は前年比 ' +
        fmtSignedPct((cur.sales - prev.sales) / prev.sales) +
        '、' + dim.label + 'で伸びの最大は ' + data.focus.name;
    } else {
      headline = y + '年' + scope + 'は ' + data.focus.name + ' が' + dim.label +
        '別の売上トップ（全体の' + fmtPct(cur.sales ? data.focus.sales / cur.sales : 0) + '）';
    }
    root.appendChild(el('h1', null, headline));

    // KPI
    var kpis = el('div', 'kpis');
    [
      ['売上', fmtYen(cur.sales), cur.sales, prev ? prev.sales : null, 'pct'],
      ['利益', fmtYen(cur.profit), cur.profit, prev ? prev.profit : null, 'pct'],
      ['利益率', fmtPct(margin(cur)), margin(cur), prev ? margin(prev) : null, 'pt']
    ].forEach(function (k) {
      var card = el('div', 'kpi');
      card.appendChild(el('div', 'kpi-label', k[0]));
      card.appendChild(el('div', 'kpi-value', k[1]));
      card.appendChild(deltaNode(k[2], k[3], k[4]));
      kpis.appendChild(card);
    });
    root.appendChild(kpis);

    drawBarChart(dim, y, data);

    root.appendChild(el('p', 'footer',
      'データ: ' + DATASOURCE_NAME + '（静的スナップショット） ・ 年はオーダー日基準 ・ 青＝前年からの伸び額が最大（前年がない年は売上最大） ・ 書き出し: ' +
      (exportedAt ? fmtTime(exportedAt) : '-')));
  }

  function boot() {
    if (!root) { return; }
    root.textContent = '';
    root.appendChild(el('p', 'muted', '読み込み中…'));
    fetch(DATA_URL).then(function (res) {
      if (!res.ok) { throw new Error('HTTP ' + res.status + ' while loading ' + DATA_URL); }
      return res.json();
    }).then(function (json) {
      var c = json.cols;
      raw = json.rows.map(function (a) {
        var o = {}; c.forEach(function (n, i) { o[n] = a[i]; }); return o;
      });
      exportedAt = json.meta && json.meta.exportedAt ? new Date(json.meta.exportedAt) : null;
      var years = {};
      raw.forEach(function (r) { years[r.year] = true; });
      state.years = Object.keys(years).map(Number).sort(function (a, b) { return a - b; });
      state.year = state.years[state.years.length - 1];
      buildSubGroups();
      refresh();
      window.addEventListener('resize', function () { render(); });
    }).catch(function (err) {
      renderError((err && err.message) || String(err));
    });
  }

  boot();
})();
