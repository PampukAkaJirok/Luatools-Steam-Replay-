'use strict';

const { listTargets, Session, findTarget } = require('../src/cdp');

const EXPR = `(function () {
  var removed = [];
  var s = document.getElementById('luatools-replay-section');
  if (s) { s.parentNode.removeChild(s); removed.push('section'); }
  var st = document.getElementById('luatools-replay-style');
  if (st) { st.parentNode.removeChild(st); removed.push('style'); }
  return removed;
})()`;

async function main() {
  const targets = await listTargets();
  const target =
    findTarget(targets, (t) => /replay/i.test(t.url || '')) ||
    findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com'));
  if (!target) {
    console.error('No Replay/store tab found.');
    process.exit(1);
  }

  const session = new Session(target.webSocketDebuggerUrl);
  try {
    const removed = await session.evaluate(EXPR);
    console.log(removed.length ? 'removed: ' + removed.join(', ') : 'nothing to remove');
  } finally {
    session.close();
  }
}

main().catch((err) => {
  console.error('reset failed:', err.message);
  process.exit(1);
});
