'use strict';

const installer = require('../src/installer');
const cdp = require('../src/cdp');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

let failed = 0;

function ok(cond, label) {
  if (cond) console.log('  ok    ' + label);
  else {
    failed++;
    console.log('  FAIL  ' + label);
  }
}

async function waitFor(session, expr, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await session.evaluate(expr, 5000);
      if (v) return v;
    } catch {}
    await sleep(250);
  }
  throw new Error('timeout: ' + expr);
}

async function screen(session) {
  return session.evaluate('window.__LTR_UI ? window.__LTR_UI.screen : ""', 5000);
}

async function send(session, action, opts) {
  await session.evaluate(
    'window.__LTR_SEND(' + JSON.stringify(action) + ',' + JSON.stringify(opts || {}) + ')',
    5000,
  );
}

async function main() {
  let targetId = null;
  const pending = installer.run('install', {
    onTarget: (id) => {
      targetId = id;
    },
  });

  const t0 = Date.now();
  while (!targetId && Date.now() - t0 < 15000) await sleep(100);
  if (!targetId) throw new Error('вкладка не открылась');

  const session = new cdp.Session(await cdp.tabWsUrl(targetId));
  await session.connect();

  try {
    await waitFor(session, 'window.__LTR_UI && window.__LTR_UI.screen === "check"', 30000);
    const checks = await session.evaluate('(window.__LTR_UI.checks || []).length', 5000);
    const blocked = await session.evaluate('window.__LTR_UI.blocked', 5000);
    const presets = await session.evaluate('(window.__LTR_UI.presets || []).length', 5000);
    ok((await screen(session)) === 'check', 'экран проверки');
    ok(checks === 7, 'проверок 7, получено ' + checks);
    ok(!blocked, 'нет блокировки: ' + JSON.stringify(blocked));
    ok(presets >= 1, 'пресетов ' + presets);

    await send(session, 'next');
    await waitFor(session, 'window.__LTR_UI.screen === "setup"', 10000);
    ok((await screen(session)) === 'setup', 'переход на настройки');

    const dir = await session.evaluate('window.__LTR_UI.form.dir', 5000);
    ok(!!dir, 'папка по умолчанию: ' + dir);

    const field = await session.evaluate(
      '(function(){var i=document.querySelector("input[type=text]");return i?i.value:"none";})()',
      5000,
    );
    ok(field !== 'none' && field === dir, 'поле пути на месте: ' + field);

    await send(session, 'back');
    await waitFor(session, 'window.__LTR_UI.screen === "check"', 10000);
    ok((await screen(session)) === 'check', 'возврат назад');

    await send(session, 'retry-detect');
    await waitFor(session, 'window.__LTR_UI.busy === false', 15000);
    ok((await screen(session)) === 'check', 'повторная проверка');
  } finally {
    await send(session, 'close');
    session.close();
  }

  const res = await pending;
  ok(res.ok, 'чистое завершение: ' + JSON.stringify({ ok: res.ok, aborted: res.aborted }));
  ok(res.state.screen === 'done' || res.state.screen === 'check', 'финальный экран ' + res.state.screen);

  console.log(failed ? '\nПРОВАЛОВ: ' + failed : '\nвсе проверки пройдены');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('FAIL ' + err.message);
  process.exit(1);
});
