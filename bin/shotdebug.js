'use strict';

const fs = require('fs');
const { listTargets, Session, findTarget } = require('../src/cdp');

async function tryShot(session, label, params) {
  const t0 = Date.now();
  try {
    const shot = await session.send('Page.captureScreenshot', params, 8000);
    fs.writeFileSync(`shot-${label}.png`, Buffer.from(shot.data, 'base64'));
    console.log(label, 'OK', Date.now() - t0 + 'ms', 'bytes=' + shot.data.length);
    return true;
  } catch (err) {
    console.log(label, 'FAIL', Date.now() - t0 + 'ms', err.message);
    return false;
  }
}

async function main() {
  const targets = await listTargets();
  console.log('targets:', targets.length);

  const replay = findTarget(targets, (t) => /replay/i.test(t.url || ''));
  const other = findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com') && !/replay/i.test(t.url));

  for (const [name, t] of [['replay', replay], ['store', other]]) {
    if (!t) { console.log(name, ': not found'); continue; }
    console.log('\n== ' + name + ' :: ' + t.url.slice(0, 70));
    const s = new Session(t.webSocketDebuggerUrl);
    try {
      await s.send('Page.enable');
      await tryShot(s, name + '-default', { format: 'png' });
      await tryShot(s, name + '-nosurface', { format: 'png', fromSurface: false });
      await tryShot(s, name + '-jpeg', { format: 'jpeg', quality: 60 });
      const vis = await s.evaluate(`JSON.stringify({vis:document.visibilityState, hidden:document.hidden, w:innerWidth, h:innerHeight})`);
      console.log('page:', vis);
    } finally {
      s.close();
    }
  }
}

main().catch((e) => { console.error('fatal', e.message); process.exit(1); });
