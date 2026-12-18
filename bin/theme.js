'use strict';

const { listTargets, Session, findTarget } = require('../src/cdp');

const EXPR = `(function () {
  function norm(s) { return String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase(); }
  function smallestContaining(needle) {
    var want = norm(needle), best = null;
    var all = document.querySelectorAll('body *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (norm(el.textContent).indexOf(want) === -1) continue;
      if (!best || el.querySelectorAll('*').length < best.querySelectorAll('*').length) best = el;
    }
    return best;
  }
  function paint(el) {
    if (!el) return null;
    var cs = getComputedStyle(el);
    return {
      tag: el.tagName.toLowerCase(),
      cls: String(typeof el.className === 'string' ? el.className : '').slice(0, 45),
      bg: cs.backgroundColor,
      color: cs.color,
      border: cs.borderColor,
      radius: cs.borderRadius,
      opacity: cs.opacity,
      bgImage: cs.backgroundImage === 'none' ? 'none' : cs.backgroundImage.slice(0, 60),
    };
  }

  var faq = smallestContaining('частые вопросы');
  var games = smallestContaining('взгляните на игры');

  var container = faq;
  while (container && games && !container.contains(games)) container = container.parentElement;

  var panel = faq;
  while (panel && panel.parentElement && panel.parentElement !== container) panel = panel.parentElement;

  var chain = [];
  for (var cur = faq; cur && cur !== document.body && chain.length < 8; cur = cur.parentElement) {
    chain.push(paint(cur));
  }

  return {
    body: paint(document.body),
    html: paint(document.documentElement),
    faqHeading: paint(faq),
    faqPanel: paint(panel),
    container: paint(container),
    gamesSection: paint(games),
    nearestSection: paint(faq.closest ? faq.closest('section') : null),
    chain: chain,
  };
})()`;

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
    const theme = await session.evaluate(EXPR);
    console.log(JSON.stringify(theme, null, 2));
  } finally {
    session.close();
  }
}

main().catch((err) => {
  console.error('theme probe failed:', err.message);
  process.exit(1);
});
