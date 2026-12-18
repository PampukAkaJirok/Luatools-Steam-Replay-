'use strict';

const { listTargets, Session, findTarget } = require('../src/cdp');

const EXPR = `((function () {
  var el = document.getElementById('luatools-replay-section');
  if (!el) return { present: false };

  var cs = getComputedStyle(el);
  var styleEl = document.getElementById('luatools-replay-style');

  var layers = [];
  for (var cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
    var s = getComputedStyle(cur);
    if (s.backgroundImage !== 'none' || s.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      layers.push({
        node: cur.tagName.toLowerCase() + (cur.id ? '#' + cur.id : '') +
          (typeof cur.className === 'string' && cur.className ? '.' + cur.className.split(' ')[0] : ''),
        bg: s.backgroundColor,
        img: s.backgroundImage === 'none' ? 'none' : s.backgroundImage.slice(0, 50),
        position: s.position,
        z: s.zIndex,
      });
    }
  }

  return {
    present: true,
    sectionBg: cs.backgroundColor,
    sectionBgImage: cs.backgroundImage === 'none' ? 'none' : cs.backgroundImage.slice(0, 60),
    sectionZ: cs.zIndex,
    sectionPosition: cs.position,
    styleTagText: styleEl ? styleEl.textContent.split('\\n').slice(0, 6).join('\\n') : null,
    layers: layers,
  };
}))()`;

async function main() {
  const targets = await listTargets();
  const target =
    findTarget(targets, (t) => /replay/i.test(t.url || '')) ||
    findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com'));
  if (!target) {
    console.error('No Replay tab found.');
    process.exit(1);
  }

  const session = new Session(target.webSocketDebuggerUrl);
  try {
    const out = await session.evaluate(EXPR);
    console.log(JSON.stringify(out, null, 2));
  } finally {
    session.close();
  }
}

main().catch((err) => {
  console.error('bgcheck failed:', err.message);
  process.exit(1);
});
