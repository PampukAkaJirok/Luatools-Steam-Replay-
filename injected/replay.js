(function () {
  'use strict';

  var WANT = String(window.__LTR_WANT || '');
  if (window.__LTR && String(window.__LTR.hash) === WANT) return;

  var SECTION_ID = 'luatools-replay-section';
  var STYLE_ID = 'luatools-replay-style';
  var VERSION = 2;

  var ANCHOR_FAQ = 'частые вопросы';
  var ANCHOR_GAMES = 'взгляните на игры';

  var state = { sort: 'hours', filter: 'all' };

  function norm(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function smallestContaining(needle) {
    var want = norm(needle);
    var best = null;
    var all = document.querySelectorAll('body *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (norm(el.textContent).indexOf(want) === -1) continue;
      if (!best || el.querySelectorAll('*').length < best.querySelectorAll('*').length) {
        best = el;
      }
    }
    return best;
  }

  function findAnchor() {
    var faq = smallestContaining(ANCHOR_FAQ);
    if (!faq) return null;

    var games = smallestContaining(ANCHOR_GAMES);
    var container = faq;
    while (container && games && !container.contains(games)) {
      container = container.parentElement;
    }

    if (container && container !== document.body) {
      var panel = faq;
      while (panel && panel.parentElement && panel.parentElement !== container) {
        panel = panel.parentElement;
      }
      if (panel && panel.parentElement === container) {
        return { container: container, before: panel };
      }
    }

    var section = faq.closest ? faq.closest('section') : null;
    if (section && section.parentElement) {
      return { container: section.parentElement, before: section };
    }
    return null;
  }

  function fmtHours(game) {
    if (game.playtimeHours == null) return '—';
    return (Math.round(game.playtimeHours * 10) / 10) + ' ч';
  }

  function fmtDate(unixSeconds) {
    if (!unixSeconds) return '—';
    var d = new Date(unixSeconds * 1000);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function visibleGames(data) {
    var list = (data && data.games) ? data.games.slice() : [];
    if (state.filter === 'played') {
      list = list.filter(function (g) { return g.playtimeMinutes != null && g.playtimeMinutes > 0; });
    }
    list.sort(function (a, b) {
      if (state.sort === 'name') return a.name.localeCompare(b.name, 'ru');
      if (state.sort === 'last') return (b.lastPlayed || 0) - (a.lastPlayed || 0);
      var am = a.playtimeMinutes, bm = b.playtimeMinutes;
      if (am == null && bm == null) return a.name.localeCompare(b.name, 'ru');
      if (am == null) return 1;
      if (bm == null) return -1;
      if (bm !== am) return bm - am;
      return a.name.localeCompare(b.name, 'ru');
    });
    return list;
  }

  function totals(data) {
    var games = (data && data.games) || [];
    var minutes = 0;
    var withTime = 0;
    for (var i = 0; i < games.length; i++) {
      if (games[i].playtimeMinutes != null) {
        minutes += games[i].playtimeMinutes;
        withTime++;
      }
    }
    return { total: games.length, withTime: withTime, hours: Math.round((minutes / 60) * 10) / 10 };
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(label, active, onClick) {
    var b = el('button', 'ltr-chip' + (active ? ' is-active' : ''), label);
    b.type = 'button';
    b.addEventListener('click', function (ev) {
      ev.preventDefault();
      onClick();
      window.__LTR.render(true);
    });
    return b;
  }

  var CSS = [
    '#luatools-replay-section{',
    '  margin:18px 0;padding:20px 22px;border-radius:8px;',
    '  background:__PANEL_BG__;',
    '  border:1px solid rgba(255,255,255,.09);',
    '  color:inherit;font-size:14px;line-height:1.5;box-sizing:border-box;',
    '}',
    '#luatools-replay-section *{box-sizing:border-box;}',
    '.ltr-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;}',
    '.ltr-title{margin:0;font-size:22px;font-weight:700;color:inherit;}',
    '.ltr-badge{',
    '  font-size:11px;letter-spacing:.4px;text-transform:uppercase;',
    '  padding:3px 8px;border-radius:4px;',
    '  background:rgba(102,192,244,.16);color:#66c0f4;border:1px solid rgba(102,192,244,.35);',
    '}',
    '.ltr-sub{margin:0 0 14px;opacity:.75;max-width:78ch;}',
    '.ltr-summary{display:flex;gap:26px;flex-wrap:wrap;margin-bottom:14px;}',
    '.ltr-stat b{display:block;font-size:20px;font-weight:700;color:#66c0f4;}',
    '.ltr-stat span{font-size:12px;opacity:.7;}',
    '.ltr-controls{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;}',
    '.ltr-chip{',
    '  font:inherit;font-size:12px;padding:5px 11px;border-radius:4px;cursor:pointer;',
    '  background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:inherit;',
    '}',
    '.ltr-chip:hover{background:rgba(255,255,255,.12);}',
    '.ltr-chip.is-active{background:#66c0f4;border-color:#66c0f4;color:#0d1b2a;font-weight:600;}',
    '.ltr-list{list-style:none;margin:0;padding:0;}',
    '.ltr-row{',
    '  display:grid;grid-template-columns:1fr 92px 110px;gap:12px;align-items:center;',
    '  padding:8px 10px;border-radius:5px;border-bottom:1px solid rgba(255,255,255,.06);',
    '}',
    '.ltr-row:nth-child(odd){background:rgba(255,255,255,.03);}',
    '.ltr-row:hover{background:rgba(255,255,255,.07);}',
    '.ltr-name{color:#c7d5e0;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ltr-name:hover{color:#66c0f4;text-decoration:underline;}',
    '.ltr-hours{text-align:right;font-variant-numeric:tabular-nums;font-weight:600;color:#66c0f4;}',
    '.ltr-last{text-align:right;font-variant-numeric:tabular-nums;opacity:.65;font-size:13px;}',
    '.ltr-empty{opacity:.7;font-style:italic;padding:8px 0;}',
    '.ltr-foot{margin-top:12px;font-size:12px;opacity:.55;}',
    '@media (max-width:640px){',
    '  .ltr-row{grid-template-columns:1fr 70px;}',
    '  .ltr-last{display:none;}',
    '}',
  ].join('\n');

  function detectPanelBackground() {
    var fallback = 'rgb(27, 40, 56)';
    var bg;
    try {
      bg = getComputedStyle(document.body).backgroundColor;
    } catch (e) {
      return fallback;
    }
    var m = String(bg).match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!m) return fallback;
    var r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    if (r + g + b === 0) return fallback;
    var k = 0.06;
    return 'rgb(' +
      Math.round(r + (255 - r) * k) + ',' +
      Math.round(g + (255 - g) * k) + ',' +
      Math.round(b + (255 - b) * k) + ')';
  }

  function ensureStyle() {
    var css = CSS.replace('__PANEL_BG__', detectPanelBackground());
    var style = document.getElementById(STYLE_ID);
    if (style) {
      if (style.textContent !== css) style.textContent = css;
      return;
    }
    style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  function buildSection(data) {
    var t = totals(data);
    var games = visibleGames(data);

    var root = el('div', 'ltr-section');
    root.id = SECTION_ID;
    root.__ltrSig = String(data.sig || '');

    var head = el('div', 'ltr-head');
    head.appendChild(el('h2', 'ltr-title', 'Игры из LuaTools'));
    head.appendChild(el('span', 'ltr-badge', 'добавлено локально'));
    root.appendChild(head);

    root.appendChild(el(
      'p',
      'ltr-sub',
      'Игры, добавленные через LuaTools — они лежат в ' +
      (data && data.stPlugInDir ? data.stPlugInDir : 'папке stplug-in') +
      '. Часы — суммарное игровое время, которое Steam хранит в localconfig.vdf. ' +
      'Итоги Steam за 2026 год считают только время с 1 января по 14 декабря, ' +
      'поэтому эти цифры не совпадают с цифрами выше: они честные, но за всё время.',
    ));

    var summary = el('div', 'ltr-summary');
    [
      { v: String(t.total), l: 'игр в списке' },
      { v: String(t.withTime), l: 'с записанными часами' },
      { v: t.hours + ' ч', l: 'суммарно' },
      { v: String(games.length), l: 'показано сейчас' },
    ].forEach(function (s) {
      var box = el('div', 'ltr-stat');
      box.appendChild(el('b', null, s.v));
      box.appendChild(el('span', null, s.l));
      summary.appendChild(box);
    });
    root.appendChild(summary);

    var controls = el('div', 'ltr-controls');
    controls.appendChild(button('По часам', state.sort === 'hours', function () { state.sort = 'hours'; }));
    controls.appendChild(button('По названию', state.sort === 'name', function () { state.sort = 'name'; }));
    controls.appendChild(button('По дате', state.sort === 'last', function () { state.sort = 'last'; }));
    controls.appendChild(button('Все', state.filter === 'all', function () { state.filter = 'all'; }));
    controls.appendChild(button('Только с часами', state.filter === 'played', function () { state.filter = 'played'; }));
    root.appendChild(controls);

    var list = el('ol', 'ltr-list');
    if (!games.length) {
      list.appendChild(el('li', 'ltr-empty', 'Нет игр, подходящих под фильтр.'));
    }
    games.forEach(function (g) {
      var row = el('li', 'ltr-row');

      var link = el('a', 'ltr-name', g.name);
      link.href = 'https://store.steampowered.com/app/' + g.appId;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.title = g.name + ' (appid ' + g.appId + ')';
      row.appendChild(link);

      row.appendChild(el('span', 'ltr-hours', fmtHours(g)));
      row.appendChild(el('span', 'ltr-last', fmtDate(g.lastPlayed)));

      list.appendChild(row);
    });
    root.appendChild(list);

    root.appendChild(el(
      'div',
      'ltr-foot',
      'Данные читаются локально из stplug-in и localconfig.vdf. ' +
      'Ничего не отправляется в Steam и ничего не меняет в итогах Valve — секция видна только вам.',
    ));

    return root;
  }

  function render(force) {
    var data = window.__LTR_DATA;
    if (!data || !data.games) return 'no-data';

    ensureStyle();

    var sig = String(data.sig || '');
    var existing = document.getElementById(SECTION_ID);

    if (existing && existing.isConnected) {
      if (!force && existing.__ltrSig === sig) return 'ok';
      var fresh = buildSection(data);
      existing.parentNode.replaceChild(fresh, existing);
      return 'updated';
    }

    var anchor = findAnchor();
    if (!anchor) return 'no-anchor';

    var root = buildSection(data);
    anchor.container.insertBefore(root, anchor.before);
    return 'inserted';
  }

  window.__LTR = { render: render, version: VERSION, state: state, hash: WANT };
})();
