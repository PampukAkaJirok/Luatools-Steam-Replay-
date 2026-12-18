'use strict';

const { listTargets, Session, findTarget } = require('../src/cdp');
const { steamRoot, paths } = require('../src/steam');
const { buildGameList } = require('../src/data');

const REPLAY_URL = process.argv[2] || 'https://store.steampowered.com/replay/2026/';

async function main() {
  const root = steamRoot();
  const games = root ? buildGameList(paths(root)) : [];
  const titles = games.map((g) => g.name).filter((n) => n && n.length >= 4);
  console.log(`loaded ${games.length} LuaTools games (${titles.length} usable titles)`);

  const targets = await listTargets();

  let target = findTarget(targets, (t) => /replay/i.test(t.url || ''));
  if (!target) target = findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com'));
  if (!target) {
    console.error('No store tab found. Open the Steam store (or Replay) first.');
    process.exit(1);
  }

  console.log('target   :', target.title);
  console.log('url      :', target.url);

  const session = new Session(target.webSocketDebuggerUrl);

  try {
    if (!/replay/i.test(target.url)) {
      console.log('navigating to', REPLAY_URL);
      await session.navigate(REPLAY_URL);
      await waitForContent(session);
    }

    const info = await session.evaluate(pageInfo());
    console.log('\npage: ' + JSON.stringify(info));

    const text = await session.evaluate(textSnapshot());
    console.log('\ntext snapshot:\n' + text);

    const presence = await session.evaluate(gamePresence(titles));
    console.log('\ngame presence:');
    console.log(`  present : ${presence.present.length}`);
    console.log(`  missing : ${presence.missing.length}`);
    if (presence.present.length) console.log('  found   : ' + presence.present.join(', '));
    console.log('  sample missing: ' + presence.missing.slice(0, 15).join(', '));

    const anchors = await session.evaluate(anchorScan());
    console.log('\nanchor candidates:');
    for (const a of anchors) console.log('  ' + a);

    const skeleton = await session.evaluate(skeletonDump());
    console.log('\nskeleton:\n' + skeleton);
  } finally {
    session.close();
  }
}

function page(fn) {
  return `(${fn.toString()})()`;
}

function pageInfo() {
  return page(function () {
    return {
      href: location.href,
      title: document.title,
      readyState: document.readyState,
      bodyClass: String(document.body.className || '').slice(0, 80),
      elementCount: document.querySelectorAll('*').length,
      textLength: (document.body.innerText || '').length,
    };
  });
}

function textSnapshot() {
  return page(function () {
    const t = document.body.innerText || '';
    return t.length > 1200 ? t.slice(0, 1200) + '\n...[truncated]' : t;
  });
}

function gamePresence(titles) {
  return `(${function (titles) {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const haystack = norm(document.body.innerText || '');
    const present = [];
    const missing = [];
    for (const t of titles) {
      const n = norm(t);
      if (n.length >= 4 && haystack.includes(n)) present.push(t);
      else missing.push(t);
    }
    return { present, missing, total: titles.length };
  }})(${JSON.stringify(titles)})`;
}

function anchorScan() {
  return page(function () {
    const WANTED = [
      'Взгляните на игры, в которые вы играли в этом году',
      'Вы — то, во что вы играете',
      'Год в числах',
      'Ваше игровое время по месяцам',
      'Частые вопросы',
      'Спасибо, что были частью',
      'Всё познаётся в сравнении',
    ];
    const SKIP = /(^|\s)(focus|hover|active|selected|disabled|responsive)/;
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const out = [];

    for (const want of WANTED) {
      const needle = norm(want).toLowerCase();
      let best = null;

      for (const el of document.querySelectorAll('body *')) {
        const own = norm(el.textContent).toLowerCase();
        if (!own.includes(needle)) continue;
        if (!best || el.querySelectorAll('*').length < best.querySelectorAll('*').length) {
          best = el;
        }
      }
      if (!best) { out.push(`MISSING: ${want}`); continue; }

      const chain = [];
      let cur = best;
      for (let d = 0; cur && cur !== document.body && d < 10; d++, cur = cur.parentElement) {
        const cls = String(typeof cur.className === 'string' ? cur.className : '')
          .split(/\s+/).filter((c) => c && !SKIP.test(c)).slice(0, 3).join('.');
        chain.push(`${cur.tagName.toLowerCase()}${cls ? '.' + cls : ''}`);
      }
      out.push(`${want}\n      tag=${best.tagName.toLowerCase()} cls=${String(best.className).slice(0, 60)}\n      chain: ${chain.join(' < ')}`);
    }
    return out;
  });
}

function skeletonDump() {
  return page(function () {
    const SKIP = /(^|\s)(focus|hover|active|selected|disabled|responsive)/;
    const root = document.querySelector('#application_root') || document.body;
    const lines = [];
    let budget = 240;

    const walk = (el, depth) => {
      if (budget <= 0 || depth > 8) return;
      if (el.children.length === 0) return;
      const cls = String(typeof el.className === 'string' ? el.className : '')
        .split(/\s+/).filter((c) => c && !SKIP.test(c)).slice(0, 4).join('.');
      const id = el.id ? `#${el.id}` : '';
      lines.push(`${'  '.repeat(depth)}${el.tagName.toLowerCase()}${id}${cls ? '.' + cls : ''} [${el.children.length}]`);
      budget--;
      for (const child of el.children) walk(child, depth + 1);
    };

    walk(root, 0);
    return lines.join('\n');
  });
}

async function waitForContent(session, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const ready = await session.evaluate(
        `document.readyState === 'complete' && document.body && document.body.innerText.length > 500`,
      );
      if (ready) return;
    } catch {}
    if (Date.now() > deadline) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

main().catch((err) => {
  console.error('probe failed:', err.message);
  process.exit(1);
});
