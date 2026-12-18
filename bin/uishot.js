'use strict';

const fs = require('fs');
const path = require('path');
const installer = require('../src/installer');
const cdp = require('../src/cdp');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

async function shot(session, targetId, name) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await cdp.activateTab(targetId);
      await session.send('Page.bringToFront', {}, 5000);
      await sleep(250);
      const res = await session.send('Page.captureScreenshot', { format: 'png' }, 8000);
      const file = path.join(__dirname, '..', 'dist', 'ui-' + name + '.png');
      fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
      const head = await session.evaluate(
        'document.getElementById("app").textContent.replace(/\\s+/g," ").slice(0,70)',
        5000,
      );
      console.log('  ' + name + ': ' + head);
      return;
    } catch (err) {
      if (attempt === 2) console.log('  снимок ' + name + ' не сделан: ' + err.message);
      await sleep(500);
    }
  }
}

async function main() {
  const cfgFile = path.join(
    process.env.APPDATA || '',
    'luatools-replay',
    'config.json',
  );
  let cfgBackup = null;
  try {
    cfgBackup = fs.readFileSync(cfgFile, 'utf8');
  } catch {}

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
    try {
      await session.send('Page.enable', {}, 5000);
      await waitFor(session, 'window.__LTR_UI && window.__LTR_UI.screen === "check"', 30000);
      await shot(session, targetId, 'check');

      await session.evaluate('window.__LTR_SEND("next")', 5000);
      await waitFor(session, 'window.__LTR_UI.screen === "setup"', 10000);
      await shot(session, targetId, 'setup');

      await session.evaluate(
        'window.__LTR_CMD = {action:"install",opts:{dir:window.__LTR_UI.form.dir,autostart:true,desktop:false,removeSource:false},n:99}',
        5000,
      );
      const tp = Date.now();
      let seen = false;
      while (Date.now() - tp < 60000) {
        const has = await session.evaluate('!!document.querySelector(".log")', 5000);
        if (has) {
          seen = true;
          break;
        }
        const sc = await session.evaluate('window.__LTR_UI.screen', 5000);
        if (sc === 'done') break;
        await sleep(100);
      }
      if (seen) await shot(session, targetId, 'progress');
      await waitFor(session, 'window.__LTR_UI.screen === "done"', 90000);
      await shot(session, targetId, 'done');
      console.log('  done: ' + (await session.evaluate('window.__LTR_UI.message', 5000)));
    } finally {
      await session.evaluate('window.__LTR_SEND("close")', 5000).catch(() => {});
    }
  } finally {
    session.close();
    await pending;
    if (cfgBackup != null) {
      try {
        fs.writeFileSync(cfgFile, cfgBackup, 'utf8');
        console.log('  конфиг восстановлен');
      } catch {}
    }
  }

  console.log('ok');
  process.exit(0);
}

main().catch((err) => {
  console.error('FAIL ' + err.message);
  process.exit(1);
});
