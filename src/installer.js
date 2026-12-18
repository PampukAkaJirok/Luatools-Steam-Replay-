'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const config = require('./config');
const { detect } = require('./detect');
const setup = require('./setup');
const { runOnce, makeEnvironment, buildPayload, summarize } = require('./main');
const cdp = require('./cdp');
const { showConsole } = require('./winconsole');

const POLL_MS = 200;
const ALIVE_MS = 1500;
const PUSH_TIMEOUT = 10000;

const STEP_DEFS = [
  { id: 'detect', label: 'Проверка окружения' },
  { id: 'file', label: 'Файл' },
  { id: 'config', label: 'Конфиг' },
  { id: 'shortcut', label: 'Ярлыки' },
  { id: 'selftest', label: 'Самотест' },
  { id: 'done', label: 'Готово' },
];

const INSTALL_INDEX = {
  detect: 0,
  dir: 1,
  copy: 1,
  'node-mode': 1,
  config: 2,
  shortcut: 3,
  autostart: 3,
  source: 3,
  selftest: 4,
  done: 5,
};

const UNINSTALL_DEFS = [
  { id: 'remove', label: 'Удаление' },
  { id: 'done', label: 'Готово' },
];

const UNINSTALL_INDEX = { shortcut: 0, data: 0, exe: 0, done: 1 };

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function defaultDir() {
  const exe = setup.runningExePath();
  return exe ? path.dirname(exe) : process.cwd();
}

function presetList() {
  const dir = defaultDir();
  const list = [{ label: 'Рядом с этим файлом', path: dir }];
  const local = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'luatools-replay')
    : '';
  if (local && path.resolve(local).toLowerCase() !== path.resolve(dir).toLowerCase()) {
    list.push({ label: '%LOCALAPPDATA%\\luatools-replay', path: local });
  }
  return list;
}

function pageHtml() {
  if (pageHtml.cache !== undefined) return pageHtml.cache;
  let html = '';
  try {
    html = require('./embedded-ui');
  } catch {}
  if (!html) {
    try {
      html = fs.readFileSync(path.join(__dirname, '..', 'injected', 'installer.html'), 'utf8');
    } catch {}
  }
  pageHtml.cache = html || '';
  return pageHtml.cache;
}

function pageUrl() {
  const html = pageHtml();
  if (!html) throw new Error('страница установщика не найдена');
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

const PICK_SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -Name W -Namespace U -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);\'',
  '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$d.Description = "Папка для luatools-replay.exe"',
  '$d.ShowNewFolderButton = $true',
  '$f = New-Object System.Windows.Forms.Form',
  '$f.StartPosition = "CenterScreen"',
  '$f.ShowInTaskbar = $false',
  '$f.Opacity = 0',
  '$f.Size = New-Object System.Drawing.Size(1,1)',
  '$f.Show()',
  '[U.W]::SetForegroundWindow($f.Handle) | Out-Null',
  '$r = $d.ShowDialog($f)',
  '$f.Close()',
  'if ($r -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output ("PATH=" + $d.SelectedPath) }',
  'exit 0',
  '',
].join('\r\n');

function pickFolder() {
  const tmp = path.join(os.tmpdir(), 'ltr-pick-' + process.pid + '-' + Date.now() + '.ps1');
  try {
    fs.writeFileSync(tmp, PICK_SCRIPT, 'utf8');
    const res = spawnSync(
      'powershell',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', tmp],
      { encoding: 'utf8', timeout: 300000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    if (res.error) return { ok: false, reason: res.error.code === 'ETIMEDOUT' ? 'timeout' : 'spawn' };
    const out = String(res.stdout || '');
    const m = out.match(/^PATH=(.*)$/m);
    if (m && m[1].trim()) return { ok: true, path: m[1].trim() };
    return { ok: false, reason: 'cancel' };
  } catch {
    return { ok: false, reason: 'spawn' };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

function checksFrom(report) {
  const rows = [
    ['steam', 'Steam', report.steam],
    ['luaTools', 'LuaTools', report.luaTools],
    ['plugin', 'Плагин', report.plugin],
    ['cdp', 'CDP :8080', report.cdp],
    ['stPlugIn', 'stplug-in', report.stPlugIn],
    ['appList', 'Апплист', report.appList],
    ['localConfig', 'localconfig', report.localConfig],
  ];
  return rows.map(([key, label, item]) => ({
    key: key,
    label: label,
    status: item.status,
    value: item.value,
    message: item.message,
    link:
      key === 'luaTools' && item.status !== 'ok'
        ? { label: 'GitHub releases', href: 'https://github.com/madoiscool/LuaTools/releases' }
        : null,
  }));
}

function dataStats() {
  try {
    const env = makeEnvironment();
    if (!env) return [];
    const s = summarize(buildPayload(env.p).games);
    return [
      { v: String(s.total), l: 'игр из LuaTools' },
      { v: String(s.withHours), l: 'с часами' },
      { v: s.hours + ' ч', l: 'суммарно' },
    ];
  } catch {
    return [];
  }
}

function makeState(mode) {
  return {
    mode: mode,
    screen: mode === 'uninstall' ? 'uninstall' : 'boot',
    title: '',
    message: '',
    ok: true,
    blocked: '',
    todo: [],
    busy: false,
    checks: [],
    presets: presetList(),
    form: {
      dir: defaultDir(),
      autostart: false,
      desktop: true,
      removeSource: false,
      wipe: false,
      pickNote: '',
    },
    steps: [],
    index: mode === 'uninstall' ? UNINSTALL_INDEX : INSTALL_INDEX,
    log: [],
    result: null,
    dataDir: config.dir(),
  };
}

function applyForm(state, opts) {
  if (!opts) return;
  if (typeof opts.dir === 'string' && opts.dir.trim()) state.form.dir = opts.dir.trim();
  if (typeof opts.autostart === 'boolean') state.form.autostart = opts.autostart;
  if (typeof opts.desktop === 'boolean') state.form.desktop = opts.desktop;
  if (typeof opts.removeSource === 'boolean') state.form.removeSource = opts.removeSource;
  if (typeof opts.wipe === 'boolean') state.form.wipe = opts.wipe;
}

function pushLine(state, text, kind) {
  if (text == null) return;
  const s = String(text);
  if (s.trim() === '') return;
  state.log.push({ text: s, kind: kind || '' });
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
}

function markStep(state, step) {
  const idx = state.index[step];
  if (idx == null) return;
  for (let i = 0; i < state.steps.length; i++) {
    if (i < idx) state.steps[i].state = 'ok';
    else if (i === idx && state.steps[i].state !== 'ok') state.steps[i].state = 'on';
  }
}

function closeSteps(state, ok) {
  for (const s of state.steps) s.state = ok ? 'ok' : s.state === 'on' ? 'bad' : s.state;
}

function pushExpr(json) {
  return (
    '(function(){try{if(typeof window.__LTR_PUSH!=="function")return "no-push";' +
    'return window.__LTR_PUSH(' +
    JSON.stringify(json) +
    ');}catch(e){return "err:"+e.message;}})()'
  );
}

async function doDetect(ctx) {
  const { state } = ctx;
  const report = await detect({ config: config.load() || {} });
  ctx.report = report;
  state.checks = checksFrom(report);
  state.busy = false;
  state.todo = [];

  if (state.mode === 'uninstall') {
    state.blocked = '';
    state.screen = 'uninstall';
    return;
  }

  if (report.steam.status === 'fail') {
    state.blocked =
      'Steam не найден — установка невозможна: секции негде появиться. Установите Steam и повторите проверку.';
  } else if (report.luaTools.status === 'fail') {
    state.blocked =
      'LuaTools не найден — установка невозможна. Скачайте его с GitHub (ссылка в строке выше) и повторите проверку.';
  } else {
    state.blocked = '';
  }
  state.screen = 'check';
}

async function doPickFolder(ctx) {
  const { state } = ctx;
  const picked = pickFolder();
  if (picked.ok) {
    state.form.dir = picked.path;
    state.form.pickNote = '';
    return;
  }
  state.form.pickNote =
    picked.reason === 'timeout'
      ? 'Диалог не отвечает — введите путь вручную.'
      : picked.reason === 'cancel'
        ? ''
        : 'Диалог недоступен — введите путь вручную.';
}

async function runInstall(ctx) {
  const { state, push } = ctx;
  state.busy = true;
  state.screen = 'progress';
  state.title = 'Установка';
  state.message = '';
  state.ok = true;
  state.log = [];
  state.result = null;
  state.steps = STEP_DEFS.map((s) => ({ id: s.id, label: s.label, state: '' }));

  const answers = {
    dir: state.form.dir || defaultDir(),
    autostart: !!state.form.autostart,
    desktop: !!state.form.desktop,
    removeSource: !!state.form.removeSource,
    openReplay: true,
    wipe: !!state.form.wipe,
  };

  const emit = (step, ok, msg) => {
    markStep(state, step);
    if (msg != null) pushLine(state, msg, ok ? '' : 'error');
    push();
  };

  let result;
  try {
    result = await setup.install({ emit: emit, answers: answers, yes: true });
  } catch (err) {
    pushLine(state, 'сбой установки: ' + err.message, 'error');
    config.log('installer: ' + err.message);
    result = { ok: false, test: 'fail' };
  }

  state.busy = false;
  closeSteps(state, !!result.ok);
  state.result = { ok: !!result.ok, test: result.test || '', stats: dataStats() };

  const blocked =
    result.report &&
    (result.report.steam.status === 'fail' || result.report.luaTools.status === 'fail');

  if (blocked) {
    state.screen = 'blocked';
    state.ok = false;
    state.title = 'Установка прервана';
    state.message =
      result.report.steam.status === 'fail'
        ? 'Steam не найден — установка невозможна.'
        : 'LuaTools не найден — установка невозможна. Скачайте его с GitHub и повторите проверку.';
    state.todo = [
      { text: 'Откройте LuaTools и установите плагин', link: { label: 'releases', href: 'https://github.com/madoiscool/LuaTools/releases' } },
      { text: 'Полностью перезапустите Steam' },
      { text: 'Запустите luatools-replay.exe снова' },
    ];
  } else if (result.test === 'fail') {
    state.screen = 'done';
    state.ok = false;
    state.title = 'Установка выполнена, но самотест не пройден';
    state.message = 'Подробности: ' + config.logFile();
  } else if (result.test === 'deferred') {
    state.screen = 'done';
    state.ok = true;
    state.title = 'Установка завершена';
    state.message =
      'Данные в порядке. Секция «Игры из LuaTools» появится, когда вы откроете итоги Steam в клиенте Steam.';
  } else {
    state.screen = 'done';
    state.ok = true;
    state.title = 'Установка завершена';
    state.message = 'Инжект проверен: секция «Игры из LuaTools» есть на странице итогов Steam.';
  }
  push();
}

async function runUninstall(ctx) {
  const { state, push } = ctx;
  state.busy = true;
  state.screen = 'progress';
  state.title = 'Удаление';
  state.message = '';
  state.ok = true;
  state.log = [];
  state.result = null;
  state.steps = UNINSTALL_DEFS.map((s) => ({ id: s.id, label: s.label, state: '' }));

  const emit = (step, ok, msg) => {
    markStep(state, step);
    if (msg != null) pushLine(state, msg, ok ? '' : 'error');
    push();
  };

  try {
    await setup.uninstall({ emit: emit, answers: { wipe: !!state.form.wipe }, yes: true });
  } catch (err) {
    pushLine(state, 'сбой удаления: ' + err.message, 'error');
    config.log('installer: ' + err.message);
  }

  state.busy = false;
  closeSteps(state, true);
  state.result = { ok: true, stats: [] };
  state.screen = 'done';
  state.ok = true;
  state.title = 'Удаление завершено';
  state.message = 'Файлы LuaTools и Steam не затронуты. Конфиг и лог — в ' + config.dir() + '.';
  push();
}

async function doOpenReplay(ctx) {
  const { state } = ctx;
  try {
    const nav = await setup.navigateToReplay();
    if (nav.ok) {
      ctx.close = true;
      return;
    }
    state.message = 'Не удалось открыть итоги Steam (' + nav.reason + '). Откройте их вручную.';
  } catch (err) {
    state.message = 'Не удалось открыть итоги Steam: ' + err.message;
  }
}

function doOpenFolder(state) {
  const dir = state.form.dir || defaultDir();
  try {
    const child = spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {}
}

async function dispatch(cmd, ctx) {
  const { state } = ctx;
  const action = String(cmd.action || '');
  const opts = cmd.opts || {};

  if (action === 'retry-detect') {
    await doDetect(ctx);
  } else if (action === 'next') {
    if (!state.blocked && !state.busy) state.screen = 'setup';
  } else if (action === 'back') {
    if (!state.busy) state.screen = 'check';
  } else if (action === 'pick-folder') {
    await doPickFolder(ctx);
  } else if (action === 'install') {
    applyForm(state, opts);
    await runInstall(ctx);
  } else if (action === 'finish') {
    if (!state.busy && state.result) state.screen = 'done';
  } else if (action === 'open-replay') {
    await doOpenReplay(ctx);
  } else if (action === 'open-folder') {
    doOpenFolder(state);
  } else if (action === 'close') {
    ctx.close = true;
  } else if (action === 'uninstall-confirm') {
    applyForm(state, opts);
    await runUninstall(ctx);
  }
}

async function waitForSocket(targetId) {
  for (let i = 0; i < 20; i++) {
    try {
      return await cdp.tabWsUrl(targetId);
    } catch {
      await sleep(300);
    }
  }
  throw new Error('страница установщика не подключилась к CDP');
}

async function run(mode, hooks) {
  const state = makeState(mode);
  const ctx = { state: state, report: null, close: false, push: null };

  let targetId;
  try {
    targetId = await cdp.openTab(pageUrl());
  } catch (err) {
    return { ok: false, reason: 'open-tab', error: err.message, state: state };
  }
  if (hooks && typeof hooks.onTarget === 'function') {
    try {
      hooks.onTarget(targetId);
    } catch {}
  }

  let session = null;
  let lastJson = '';
  let lastN = 0;
  let lastAlive = 0;
  let aborted = false;

  ctx.push = () => {
    if (!session) return;
    const json = JSON.stringify(state);
    if (json === lastJson) return;
    lastJson = json;
    session.evaluate(pushExpr(json), PUSH_TIMEOUT).catch(() => {});
  };

  try {
    session = new cdp.Session(await waitForSocket(targetId));
    await session.connect();
    await doDetect(ctx);
    ctx.push();

    while (!ctx.close) {
      const now = Date.now();
      if (now - lastAlive >= ALIVE_MS) {
        lastAlive = now;
        try {
          const targets = await cdp.listTargets(2000);
          if (!targets.some((t) => t.id === targetId)) {
            aborted = true;
            break;
          }
        } catch {}
      }

      let n = 0;
      try {
        n = Number(await session.evaluate('window.__LTR_CMD ? window.__LTR_CMD.n : 0', 5000)) || 0;
      } catch {
        aborted = true;
        break;
      }

      if (n > lastN) {
        lastN = n;
        let cmd = null;
        try {
          const raw = await session.evaluate('JSON.stringify(window.__LTR_CMD || null)', 5000);
          cmd = raw ? JSON.parse(raw) : null;
        } catch {
          aborted = true;
          break;
        }
        if (cmd) {
          try {
            await dispatch(cmd, ctx);
          } catch (err) {
            pushLine(state, 'ошибка: ' + err.message, 'error');
            config.log('installer: ' + err.message);
            ctx.push();
          }
        }
        if (ctx.close) break;
      }

      ctx.push();
      await sleep(POLL_MS);
    }
  } catch (err) {
    aborted = true;
    config.log('installer: ' + err.message);
  } finally {
    if (session) session.close();
  }

  if (ctx.close) {
    try {
      await cdp.closeTab(targetId);
    } catch {}
  }

  return { ok: !aborted, aborted: aborted, state: state };
}

function printNoCdp(report) {
  showConsole();
  console.log('');
  console.log('  luatools-replay: инжект невозможен — порт 8080 не отвечает.');
  console.log('');
  console.log('  Что сделать:');
  if (report && report.steam.status === 'fail') {
    console.log('    1. Установите Steam: https://store.steampowered.com/about/');
    console.log('    2. Запустите luatools-replay.exe снова');
  } else if (report && /не запущен/i.test(report.cdp.message)) {
    console.log('    1. Запустите Steam');
    console.log('    2. Запустите luatools-replay.exe снова');
  } else {
    console.log('    1. Откройте LuaTools -> Установить плагин');
    console.log('    2. Полностью перезапустите Steam');
    console.log('    3. Запустите luatools-replay.exe снова');
  }
  console.log('');
  console.log('  LuaTools: https://github.com/madoiscool/LuaTools/releases');
  console.log('  Консольный мастер: luatools-replay.exe --console');
  console.log('');
}

async function start(mode) {
  const report = await detect({ config: config.load() || {} });
  if (report.cdp.status !== 'ok') {
    printNoCdp(report);
    return 1;
  }

  hideConsoleSafe();
  let res;
  try {
    res = await run(mode);
  } catch (err) {
    res = { ok: false, aborted: true, error: err.message, state: null };
  }

  if (res.ok) return 0;

  const done = res.state && res.state.screen === 'done';
  if (done) return 0;

  showConsole();
  console.log('');
  console.log(
    '  Вкладка установщика закрыла' + (res.error ? 'сь (' + res.error + ')' : 'сь') + '.',
  );
  if (res.state && res.state.busy) {
    console.log('  Установка могла не завершиться. Запустите файл ещё раз.');
  } else if (res.state && res.state.screen !== 'done') {
    console.log('  Установка не была завершена. Запустите файл ещё раз.');
  }
  console.log('');
  return 1;
}

function hideConsoleSafe() {
  try {
    require('./winconsole').hideConsole();
  } catch {}
}

module.exports = { run, start, pageHtml, pickFolder, printNoCdp };
