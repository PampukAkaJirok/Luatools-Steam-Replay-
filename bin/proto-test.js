'use strict';

const { execSync } = require('child_process');
const { listTargets } = require('../src/cdp');

const URL_TO_OPEN = 'https://store.steampowered.com/replay/2026/';

function storeTabs() {
  return listTargets().then((t) =>
    t
      .filter((x) => x.type === 'page' && x.webSocketDebuggerUrl && (x.url || '').includes('store.steampowered.com'))
      .map((x) => x.url.slice(0, 75)),
  );
}

function tryProtocol(proto) {
  const cmd = `powershell -NoProfile -NonInteractive -Command "Start-Process '${proto}${URL_TO_OPEN}'"`;
  try {
    execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, windowsHide: true });
    return true;
  } catch (err) {
    console.log('  failed to send: ' + err.message.slice(0, 100));
    return false;
  }
}

function waitForTab(seconds) {
  return new Promise((resolve) => {
    let n = 0;
    const iv = setInterval(() => {
      n++;
      storeTabs().then((a) => {
        if (a.length) {
          clearInterval(iv);
          resolve(a);
        } else if (n >= seconds) {
          clearInterval(iv);
          resolve([]);
        }
      }).catch(() => {});
    }, 1000);
  });
}

async function main() {
  const proto = process.argv[2] || 'steam://url/';
  console.log('protocol: ' + proto);

  const before = await storeTabs();
  console.log('before  : ' + JSON.stringify(before));

  if (!tryProtocol(proto)) return;

  const after = await waitForTab(15);
  console.log('after   : ' + JSON.stringify(after));

  const all = await listTargets();
  console.log('all pages:');
  for (const t of all) {
    if (t.type !== 'page') continue;
    const u = t.url || '';
    if (u.startsWith('about:blank')) continue;
    console.log('  ' + u.slice(0, 100));
  }
}

main().catch((e) => { console.error('fatal', e.message); process.exit(1); });
