'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { execSync } = require('child_process');
const config = require('./config');
const { detect, formatReport, LUA_TOOLS_RELEASES } = require('./detect');
const { runOnce, buildPayload, makeEnvironment, summarize } = require('./main');
const { listTargets, Session, findTarget } = require('./cdp');

function runningExePath() {
  const p = process.execPath;
  if (!p) return null;
  if (path.basename(p).toLowerCase() === 'node.exe') return null;
  try {
    if (!fs.existsSync(p)) return null;
  } catch {
    return null;
  }
  return p;
}

function makeAsker(assumeYes) {
  const interactive = !!process.stdin.isTTY && !assumeYes;
  let rl = null;

  return async function ask(label, def) {
    if (!interactive) {
      console.log(label + def + '  (авто)');
      return def;
    }
    if (!rl) {
      rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    }
    const suffix = def ? '[' + def + '] ' : '';
    const answer = await new Promise((resolve) => {
      rl.question(label + suffix, resolve);
    });
    const trimmed = String(answer || '').trim();
    return trimmed || def;
  };
}

function askYesNo(ask, label, def) {
  const bracket = def ? ' [Y/n]: ' : ' [y/N]: ';
  return ask(label + bracket, def ? 'Y' : 'n').then((a) => {
    const v = String(a).trim().toLowerCase();
    if (v === 'y' || v === 'yes' || v === 'д' || v === 'да') return true;
    if (v === 'n' || v === 'no' || v === 'н' || v === 'нет') return false;
    return def;
  });
}

function powershell(script) {
  try {
    return execSync(`powershell -NoProfile -NonInteractive -Command "${script}"`, {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return '';
  }
}

function createShortcut(lnkPath, target, args, workingDir) {
  const script =
    `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnkPath}'); ` +
    `$s.TargetPath='${target}'; ` +
    `$s.Arguments='${args || ''}'; ` +
    `$s.WorkingDirectory='${workingDir || path.dirname(target)}'; ` +
    `$s.Save()`;
  powershell(script);
  try {
    return fs.existsSync(lnkPath);
  } catch {
    return false;
  }
}

function removeFile(p) {
  try {
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      return true;
    }
  } catch {}
  return false;
}

function shortcutPaths() {
  const appData = process.env.APPDATA || '';
  const userHome = process.env.USERPROFILE || '';
  const desktop = powershell("[Environment]::GetFolderPath('Desktop')").trim() ||
    path.join(userHome, 'Desktop');
  return {
    startMenu: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'luatools-replay.lnk'),
    startup: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'luatools-replay.lnk'),
    desktop: path.join(desktop, 'luatools-replay.lnk'),
  };
}

const REPLAY_URL = 'https://store.steampowered.com/replay/2026/';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function openInSteamBrowser(url) {
  try {
    const cmd =
      "powershell -NoProfile -NonInteractive -Command \"Start-Process 'steam://openurl/" +
      url +
      "'\"";
    execSync(cmd, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

const REPLAY_PAGE_RE = /store\.steampowered\.com\/replay\/\d+\/\d+/i;

async function findStoreTab() {
  let targets;
  try {
    targets = await listTargets(4000);
  } catch {
    return { error: 'cdp-down' };
  }

  const replay = findTarget(targets, (t) => REPLAY_PAGE_RE.test(t.url || ''));
  if (replay) return { tab: replay, kind: 'replay' };

  const store = findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com'));
  if (store) return { tab: store, kind: 'store' };

  return { tab: null };
}

async function waitForReplayPage(seconds) {
  for (let i = 0; i < seconds; i++) {
    await sleep(500);
    const found = await findStoreTab();
    if (found.error) return found;
    if (found.kind !== 'replay') continue;

    const session = new Session(found.tab.webSocketDebuggerUrl);
    try {
      const ready = await session.evaluate(
        "document.readyState === 'complete' && document.body && document.body.innerText.length > 500",
      );
      if (ready) return found;
    } catch {
      return found;
    } finally {
      session.close();
    }
  }
  return { tab: null };
}

async function navigateToReplay() {
  const found = await findStoreTab();
  if (found.error) return { ok: false, reason: 'cdp-down' };
  if (found.kind === 'replay') return { ok: true, already: true };

  if (!openInSteamBrowser(REPLAY_URL)) {
    return { ok: false, reason: 'steam-protocol-failed' };
  }

  const landed = await waitForReplayPage(40);
  if (landed.error) return { ok: false, reason: 'cdp-down' };
  if (!landed.tab) return { ok: false, reason: 'no-replay-tab' };
  return { ok: true, already: false };
}

async function selfTest(ask, emit, answers) {
  const say = emit || ((step, ok, msg, data) => { if (msg != null) console.log(msg); });
  const pick = (key, run) =>
    answers && Object.prototype.hasOwnProperty.call(answers, key)
      ? Promise.resolve(answers[key])
      : run();

  const env = makeEnvironment();
  if (!env) {
    say('selftest-data', false, '  данные   : Steam не найден');
    return 'fail';
  }

  const payload = buildPayload(env.p);
  const s = summarize(payload.games);
  say(
    'selftest-data',
    true,
    '  данные   : ' + s.total + ' игр, ' + s.withHours + ' с часами, ' + s.hours + ' ч суммарно',
    s,
  );

  let result = await runOnce();

  if (!result.ok && result.reason === 'no-replay-tab') {
    const open = await pick('openReplay', () =>
      askYesNo(ask, ' Открыть страницу Replay в Steam для проверки?', true),
    );
    if (!open) {
      say('selftest-inject', true, '  инжект   : отложен, вкладка Replay не открыта', {
        reason: 'no-replay-tab',
      });
      return 'deferred';
    }

    say('selftest-inject', true, '  открываю Replay в Steam...', { reason: 'opening' });
    const nav = await navigateToReplay();
    if (!nav.ok) {
      say('selftest-inject', false, '  инжект   : отложен (' + nav.reason + ')', {
        reason: nav.reason,
      });
      return 'deferred';
    }
    result = await runOnce();
  }

  if (result.ok) {
    say(
      'selftest-inject',
      true,
      '  инжект   : ' + result.status + '  (' + result.tabs + ' вкладка(и) Replay)',
      { status: result.status, tabs: result.tabs },
    );
    return 'ok';
  }

  if (result.reason === 'cdp-down') {
    say('selftest-inject', false, '  инжект   : CDP недоступен — ' + (result.error || ''), {
      reason: 'cdp-down',
      error: result.error,
    });
    return 'fail';
  }
  if (result.reason === 'no-replay-tab') {
    say('selftest-inject', true, '  инжект   : вкладка Replay не открыта', {
      reason: 'no-replay-tab',
    });
    return 'deferred';
  }
  say('selftest-inject', false, '  инжект   : ошибка — ' + JSON.stringify(result), {
    reason: result.reason,
  });
  return 'fail';
}

async function install(options) {
  const opts = options || {};
  const ask = makeAsker(opts.yes);
  const answers = Object.assign({}, opts.answers || {});
  const say =
    typeof opts.emit === 'function'
      ? opts.emit
      : (step, ok, msg) => {
          if (msg != null) console.log(msg);
        };
  const pick = (key, run) =>
    Object.prototype.hasOwnProperty.call(answers, key)
      ? Promise.resolve(answers[key])
      : run();

  if (opts.dir && !Object.prototype.hasOwnProperty.call(answers, 'dir')) answers.dir = opts.dir;
  if (typeof opts.autostart === 'boolean' && !Object.prototype.hasOwnProperty.call(answers, 'autostart')) {
    answers.autostart = opts.autostart;
  }

  say('header', true, '');
  say('header', true, '  luatools-replay — установка');
  say('header', true, '  ' + '='.repeat(52));
  say('header', true, '');

  const cfg = config.load() || {};
  const report = await detect({ config: cfg });
  say('detect', report.overall !== 'fail', formatReport(report), report);
  say('detect', true, '');

  if (report.steam.status === 'fail' || report.luaTools.status === 'fail') {
    say('blocked', false, '  Установка не имеет смысла, пока окружение не готово.', report);
    if (report.luaTools.status === 'fail') {
      say('blocked', false, '  Скачайте LuaTools: ' + LUA_TOOLS_RELEASES, report);
    }
    say('blocked', false, '', report);
    return { ok: false, report: report };
  }

  if (report.cdp.status !== 'ok') {
    say('cdp-warn', false, '  Внимание: инжект заработает только после того, как цепочка', report);
    say('cdp-warn', false, '  «плагин LuaTools -> перезапуск Steam» будет завершена.', report);
    say('cdp-warn', false, '', report);
  }

  const exePath = runningExePath();
  const defaultDir = exePath ? path.dirname(exePath) : process.cwd();
  const rawDir = await pick('dir', () =>
    ask('  Куда положить luatools-replay.exe? (enter = ' + defaultDir + '): ', ''),
  );
  const targetDir = rawDir ? String(rawDir).replace(/^"|"$/g, '') : defaultDir;
  say('dir', true, '  папка    : ' + targetDir, { path: targetDir });

  let appPath = exePath;
  if (exePath && path.resolve(targetDir) !== path.resolve(path.dirname(exePath))) {
    try {
      fs.mkdirSync(targetDir, { recursive: true });
      const dest = path.join(targetDir, path.basename(exePath));
      if (path.resolve(dest) !== path.resolve(exePath)) {
        fs.copyFileSync(exePath, dest);
        appPath = dest;
        say('copy', true, '  скопировано -> ' + dest, { path: dest });
      }
    } catch (err) {
      say('copy', false, '  не удалось скопировать: ' + err.message, { error: err.message });
      appPath = exePath;
    }
  }

  if (!appPath) {
    say('node-mode', false, '  (запуск через node — ярлыки не создаются, они появятся после сборки exe)');
  }

  const autostart = await pick('autostart', () => askYesNo(ask, '  Запускать с Windows?', false));
  const desktopIcon = appPath
    ? await pick('desktop', () => askYesNo(ask, '  Иконку на рабочий стол?', true))
    : false;

  const saved = Object.assign({}, cfg, {
    steamPath: report.steam.value,
    luaToolsPath: report.luaTools.value,
    autostart: autostart,
    exePath: appPath || '',
    installedAt: new Date().toISOString(),
    version: 1,
  });
  config.save(saved);
  say('config', true, '  конфиг   : ' + config.file(), { path: config.file() });

  if (appPath) {
    const lnks = shortcutPaths();
    let made = [];

    if (createShortcut(lnks.startMenu, appPath, '', path.dirname(appPath))) made.push('меню Пуск');
    if (autostart && createShortcut(lnks.startup, appPath, '--hidden', path.dirname(appPath))) {
      made.push('автозагрузка');
    }
    if (desktopIcon && createShortcut(lnks.desktop, appPath, '', path.dirname(appPath))) {
      made.push('рабочий стол');
    }

    say('shortcut', true, '  ярлыки   : ' + (made.length ? made.join(', ') : 'не созданы'), {
      made: made,
    });

    if (autostart) {
      say('autostart', true, '             (при старте с Windows консоль скрывается, всё пишется в лог)');
    } else {
      const dropped = removeFile(lnks.startup);
      say('autostart', true, '  автозагрузка: ' + (dropped ? 'выключена, ярлык удалён' : 'выключена'), {
        removed: dropped,
      });
    }

    if (appPath !== exePath && exePath) {
      const removeOriginal = await pick('removeSource', () =>
        opts.yes
          ? Promise.resolve(false)
          : askYesNo(ask, '  Удалить исходный exe с ' + path.dirname(exePath) + '?', false),
      );
      if (removeOriginal) {
        try {
          fs.unlinkSync(exePath);
          say('source', true, '             исходный файл удалён');
        } catch {
          say('source', false, '             не удалось удалить (файл занят) — удалите вручную');
        }
      }
    }
  }

  say('selftest', true, '');
  say('selftest', true, '  Самотест:');
  const test = await selfTest(ask, say, answers);

  say('done', test !== 'fail', '');
  if (test === 'ok') {
    say('done', true, '  Готово. Откройте итоги Steam в клиенте Steam —');
    say('done', true, '  секция «Игры из LuaTools» появится в конце страницы.');
    say('done', true, '  Запуск из меню Пуск покажет живой статус поллера.');
  } else if (test === 'deferred') {
    say('done', true, '  Установка выполнена, данные в порядке.');
    say('done', true, '  Инжект проверится, когда откроете итоги Steam в клиенте Steam.');
  } else {
    say('done', false, '  Установка выполнена, но самотест не пройден.');
    say('done', false, '  Подробности: ' + config.logFile());
  }
  say('done', true, '  Лог: ' + config.logFile());
  say('done', true, '');

  return { ok: test !== 'fail', report: report, config: saved, test: test };
}

async function uninstall(options) {
  const opts = options || {};
  const ask = makeAsker(opts.yes);
  const answers = Object.assign({}, opts.answers || {});
  const say =
    typeof opts.emit === 'function'
      ? opts.emit
      : (step, ok, msg) => {
          if (msg != null) console.log(msg);
        };
  const pick = (key, run) =>
    Object.prototype.hasOwnProperty.call(answers, key)
      ? Promise.resolve(answers[key])
      : run();

  say('header', true, '');
  say('header', true, '  luatools-replay — удаление');
  say('header', true, '  ' + '='.repeat(52));
  say('header', true, '');

  const lnks = shortcutPaths();
  const removed = [];
  for (const [name, p] of Object.entries(lnks)) {
    if (removeFile(p)) removed.push(name);
  }
  say(
    'shortcut',
    true,
    '  ярлыки   : ' + (removed.length ? 'удалены (' + removed.join(', ') + ')' : 'не найдены'),
    { removed: removed },
  );

  const wipeData = await pick('wipe', () =>
    askYesNo(ask, '  Удалить конфиг и лог из ' + config.dir() + '?', false),
  );
  if (wipeData) {
    try {
      if (fs.existsSync(config.file())) fs.unlinkSync(config.file());
      if (fs.existsSync(config.logFile())) fs.unlinkSync(config.logFile());
      say('data', true, '             данные удалены');
    } catch (err) {
      say('data', false, '             не удалось удалить данные: ' + err.message);
    }
  }

  const exePath = runningExePath();
  if (exePath) {
    try {
      const pending = exePath + '.old';
      if (fs.existsSync(pending)) fs.unlinkSync(pending);
      fs.renameSync(exePath, pending);
      say('exe', true, '  exe      : переименован в ' + path.basename(pending));
      say('exe', true, '             (запущенный файл удалить нельзя — удалите .old вручную)');
    } catch {
      say('exe', false, '  exe      : удалите файл вручную: ' + exePath);
    }
  }

  say('done', true, '');
  say('done', true, '  Удаление завершено. Файлы LuaTools и Steam не затронуты.');
  say('done', true, '');
  return { ok: true };
}

module.exports = {
  install,
  uninstall,
  runningExePath,
  shortcutPaths,
  navigateToReplay,
  openInSteamBrowser,
};
