'use strict';

const fs = require('fs');
const path = require('path');
const { listTargets, Session } = require('./cdp');
const { steamRoot, paths } = require('./steam');
const { buildGameList } = require('./data');
const config = require('./config');
const embeddedLib = require('./embedded-lib');

const TICK_MS = 1500;
const DATA_REFRESH_EVERY_TICKS = 8;
const REPLAY_RE = /store\.steampowered\.com\/replay\//i;
const VERSION = '1.0.0';

const LIB_PATH = (function () {
  try {
    if (typeof __dirname !== 'string' || !__dirname) return null;
    const p = path.join(__dirname, '..', 'injected', 'replay.js');
    return fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
})();

const verbose = process.argv.includes('--verbose');
const hidden = process.argv.includes('--hidden');
const live =
  !hidden && !verbose && (!!process.stdout.isTTY || process.argv.includes('--live'));

function log() {
  const line = Array.prototype.slice.call(arguments).join(' ');
  config.log(line);
  if (!live) console.log(line);
}

function clock() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function signatureOf(games) {
  let h = 5381;
  const s = JSON.stringify(games);
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + s.length;
}

function hashOf(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function readLibrary() {
  if (LIB_PATH) {
    try {
      return fs.readFileSync(LIB_PATH, 'utf8');
    } catch {}
  }
  return embeddedLib;
}

function makeEnvironment() {
  const cfg = config.load();
  const root = steamRoot(cfg && cfg.steamPath ? cfg.steamPath : null);
  if (!root) return null;
  return { cfg: cfg, root: root, p: paths(root) };
}

function summarize(games) {
  const withHours = games.filter((g) => g.playtimeMinutes != null);
  let minutes = 0;
  for (const g of withHours) minutes += g.playtimeMinutes;
  return {
    total: games.length,
    withHours: withHours.length,
    hours: Math.round((minutes / 60) * 10) / 10,
  };
}

function buildPayload(p) {
  const games = buildGameList(p);
  return {
    sig: signatureOf(games),
    generatedAt: Math.floor(Date.now() / 1000),
    stPlugInDir: p.stPlugInDir,
    year: new Date().getFullYear(),
    games,
  };
}

function makeExpression(payload, lib) {
  const body =
    `window.__LTR_WANT=${JSON.stringify(hashOf(lib))};\n` +
    `window.__LTR_DATA=${JSON.stringify(payload)};\n` +
    `${lib}\n` +
    `return window.__LTR.render();`;
  return (
    `(function () {\n` +
    `  try {\n` +
    `    if (!document.body) return 'loading';\n` +
    `    ${body}` +
    `  } catch (e) {\n` +
    `    return 'error: ' + (e && e.message ? e.message : e);\n` +
    `  }\n` +
    `})()`
  );
}

function findReplayTabs(targets) {
  return targets.filter(
    (t) => t.type === 'page' && t.webSocketDebuggerUrl && REPLAY_RE.test(t.url || ''),
  );
}

function truncate(text, max) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function pad(label, value) {
  return '  ' + label.padEnd(11) + value;
}

function makeScreen(state) {
  const lines = [];
  lines.push('  luatools-replay ' + VERSION);
  lines.push(pad('Steam', truncate(state.root, 46)));
  lines.push(pad('Аккаунт', state.account || '(не определён)'));
  lines.push(
    pad(
      'Данные',
      state.summary
        ? state.summary.total +
            ' игр · ' +
            state.summary.withHours +
            ' с часами · ' +
            state.summary.hours +
            ' ч'
        : '—',
    ),
  );
  lines.push('');
  lines.push(
    pad('CDP :8080', state.cdpUp ? 'отвечает · ' + state.tabs + ' вкладок' : 'не отвечает'),
  );
  if (!state.cdpUp) {
    lines.push(pad('', 'перезапустите Steam, чтобы подхватился junction'));
  }
  lines.push(pad('Вкладка', state.tabTitle ? truncate(state.tabTitle, 42) : 'не открыта'));
  if (!state.tabTitle) {
    lines.push(pad('', 'откройте итоги Steam в клиенте Steam'));
  }
  lines.push(
    pad(
      'Рендер',
      state.render
        ? state.render + (state.renderAt ? ' · ' + state.renderAt : '')
        : 'ожидание',
    ),
  );
  lines.push(pad('Обновлено', state.at + ' · тик ' + state.ticks));
  lines.push('');
  lines.push(pad('Лог', truncate(config.logFile(), 52)));
  lines.push('  Ctrl+C — выход');
  return lines.join('\n');
}

function makeDrawer() {
  let drawn = 0;
  return function draw(text) {
    const lines = text.split('\n');
    let buf = '';
    if (drawn > 0) buf += '\x1b[' + drawn + 'A';
    for (const line of lines) buf += '\r\x1b[2K' + line + '\n';
    process.stdout.write(buf);
    drawn = lines.length;
  };
}

async function runOnce() {
  const env = makeEnvironment();
  if (!env) return { ok: false, reason: 'steam-not-found' };

  const lib = readLibrary();
  const payload = buildPayload(env.p);

  let targets;
  try {
    targets = await listTargets();
  } catch (err) {
    return { ok: false, reason: 'cdp-down', error: err.message, games: payload.games };
  }

  const tabs = findReplayTabs(targets);
  if (!tabs.length) {
    return { ok: false, reason: 'no-replay-tab', games: payload.games };
  }

  const session = new Session(tabs[0].webSocketDebuggerUrl);
  try {
    const status = await session.evaluate(makeExpression(payload, lib));
    return { ok: true, status: status, tabs: tabs.length, games: payload.games };
  } finally {
    session.close();
  }
}

async function start() {
  const env = makeEnvironment();
  if (!env) {
    log('Steam install not found.');
    process.exit(1);
  }
  const p = env.p;

  const draw = live ? makeDrawer() : null;

  let lib = readLibrary();
  let libMtime = LIB_PATH ? fs.statSync(LIB_PATH).mtimeMs : 0;
  let payload = buildPayload(p);

  const state = {
    root: p.root,
    account: p.account,
    summary: summarize(payload.games),
    cdpUp: false,
    tabs: 0,
    tabTitle: '',
    render: '',
    renderAt: '',
    at: clock(),
    ticks: 0,
  };

  log('steam  :', p.root);
  log('account:', p.account || '(none)');
  log('lua dir:', p.stPlugInDir);
  log('data   : ' + payload.games.length + ' games, sig ' + payload.sig);

  const sessions = new Map();
  const lastStatus = new Map();
  let tick = 0;
  let cdpWasDown = false;
  let hadTab = false;

  for (;;) {
    tick++;
    state.ticks = tick;

    if (tick % 40 === 0) {
      log(
        '[tick] waiting · ' +
          state.summary.total +
          ' games · cdp ' +
          (state.cdpUp ? 'up' : 'down') +
          ' · tab ' +
          (state.tabTitle ? 'yes' : 'no'),
      );
    }

    if (LIB_PATH) {
      try {
        const mtime = fs.statSync(LIB_PATH).mtimeMs;
        if (mtime !== libMtime) {
          libMtime = mtime;
          lib = readLibrary();
          if (verbose) log('[lib] renderer reloaded');
        }
      } catch {}
    }

    if (tick % DATA_REFRESH_EVERY_TICKS === 1 && tick > 1) {
      const next = buildPayload(p);
      if (next.sig !== payload.sig) {
        payload = next;
        state.summary = summarize(payload.games);
        log('[data] changed -> ' + payload.games.length + ' games, sig ' + payload.sig);
      }
    }

    let targets;
    try {
      targets = await listTargets();
      state.cdpUp = true;
      state.tabs = targets.length;
      if (cdpWasDown) {
        cdpWasDown = false;
        log('[cdp] available again');
      }
    } catch (err) {
      state.cdpUp = false;
      state.tabs = 0;
      state.tabTitle = '';
      if (!cdpWasDown) {
        cdpWasDown = true;
        log('[cdp] unavailable: ' + err.message);
      }
      state.at = clock();
      if (draw) draw(makeScreen(state));
      await sleep(TICK_MS);
      continue;
    }

    const replayTabs = findReplayTabs(targets);

    const alive = new Set(targets.map((t) => t.id));
    for (const [id, session] of sessions) {
      if (!alive.has(id)) {
        session.close();
        sessions.delete(id);
        lastStatus.delete(id);
      }
    }

    if (replayTabs.length === 0) {
      if (hadTab) {
        hadTab = false;
        log('[tab] Replay tab closed');
      }
      state.tabTitle = '';
      state.render = '';
      state.renderAt = '';
      if (verbose && tick % 20 === 0) log('[tick] no Replay tab open');
      state.at = clock();
      if (draw) draw(makeScreen(state));
      await sleep(TICK_MS);
      continue;
    }

    hadTab = true;
    state.tabTitle = replayTabs[0].title || '';

    for (const tab of replayTabs) {
      let session = sessions.get(tab.id);
      if (!session) {
        session = new Session(tab.webSocketDebuggerUrl);
        sessions.set(tab.id, session);
        log('[tab] Replay tab found: ' + (tab.title || '(no title)'));
      }

      try {
        const status = await session.evaluate(makeExpression(payload, lib));
        state.render = status;
        state.renderAt = clock();
        if (lastStatus.get(tab.id) !== status) {
          lastStatus.set(tab.id, status);
          log('[render] ' + status);
        } else if (verbose) {
          log('[render] ' + status + ' (unchanged)');
        }
      } catch (err) {
        log('[render] error: ' + err.message);
        session.close();
        sessions.delete(tab.id);
        lastStatus.delete(tab.id);
        state.render = 'ошибка';
        state.renderAt = clock();
      }
    }

    state.at = clock();
    if (draw) draw(makeScreen(state));
    await sleep(TICK_MS);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

module.exports = {
  start,
  runOnce,
  makeEnvironment,
  buildPayload,
  summarize,
  readLibrary,
  makeExpression,
  makeScreen,
  REPLAY_RE,
};
