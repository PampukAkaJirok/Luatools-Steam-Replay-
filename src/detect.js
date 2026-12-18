'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { steamRoot, paths, activeAccount } = require('./steam');
const { listTargets } = require('./cdp');

const LUA_TOOLS_RELEASES = 'https://github.com/madoiscool/LuaTools/releases';
const STEAM_ID_AUTORUN = 1;

function makeResult(status, value, message) {
  return {
    status,
    value: value == null ? '' : String(value),
    message: message || '',
  };
}

function runPowerShell(script, timeoutMs) {
  try {
    const out = execSync(`powershell -NoProfile -NonInteractive -Command "${script}"`, {
      encoding: 'utf8',
      timeout: timeoutMs || 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return out == null ? '' : String(out).trim();
  } catch {
    return '';
  }
}

function fileExists(p) {
  try {
    return !!p && fs.existsSync(p);
  } catch {
    return false;
  }
}

function folderSizeMb(p) {
  try {
    let bytes = 0;
    for (const f of fs.readdirSync(p)) {
      try {
        bytes += fs.statSync(path.join(p, f)).size;
      } catch {}
    }
    return Math.round((bytes / 1024 / 1024) * 10) / 10;
  } catch {
    return 0;
  }
}

function detectSteam(preferred) {
  const root = steamRoot(preferred);
  if (!root) {
    return makeResult(
      'fail',
      '',
      'Steam не найден. Установите Steam: https://store.steampowered.com/about/',
    );
  }
  return makeResult('ok', root, '');
}

function luaToolsFromRegistry() {
  const script =
    "$r=''; " +
    "foreach($k in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')){ " +
    "Get-ItemProperty $k -ErrorAction SilentlyContinue | " +
    "Where-Object { $_.DisplayName -match 'LuaTools' } | " +
    "ForEach-Object { if($r -eq ''){ $r = $_.DisplayVersion + '|' + $_.InstallLocation } } " +
    "}; $r";
  const out = runPowerShell(script);
  if (!out || out.indexOf('|') === -1) return null;
  const parts = out.split('|');
  return { version: (parts[0] || '').trim(), location: (parts[1] || '').trim() };
}

function luaToolsFromProcess() {
  const out = runPowerShell(
    "(Get-Process LuaTools -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)",
  );
  return out || null;
}

function detectLuaTools() {
  const reg = luaToolsFromRegistry();
  const proc = luaToolsFromProcess();

  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    localAppData ? path.join(localAppData, 'LuaTools', 'current', 'LuaTools.exe') : null,
    localAppData ? path.join(localAppData, 'LuaTools', 'LuaTools.exe') : null,
    localAppData ? path.join(localAppData, 'Programs', 'LuaTools', 'LuaTools.exe') : null,
    proc,
    reg && reg.location ? path.join(reg.location, 'current', 'LuaTools.exe') : null,
    reg && reg.location ? path.join(reg.location, 'LuaTools.exe') : null,
  ].filter(Boolean);

  let exe = null;
  for (const c of candidates) {
    if (fileExists(c)) {
      exe = c;
      break;
    }
  }

  const location = reg && reg.location ? reg.location : exe ? path.dirname(path.dirname(exe)) : '';
  const version = reg && reg.version ? reg.version : '';
  const source = reg ? 'реестр' : proc ? 'процесс' : exe ? 'папка' : '';

  if (!exe && !location) {
    return makeResult(
      'fail',
      '',
      'LuaTools не найден. Скачайте: ' + LUA_TOOLS_RELEASES,
    );
  }

  if (!exe) {
    return makeResult(
      'warn',
      location,
      'LuaTools найден в реестре, но файл LuaTools.exe не обнаружен.',
    );
  }

  return makeResult(
    'ok',
    path.dirname(exe),
    version ? version : '',
  );
}

function detectPlugin(luaTools) {
  const appData = process.env.APPDATA || '';
  const pluginDir = appData ? path.join(appData, 'LuaToolsGui', 'plugin') : '';
  if (!pluginDir || !fileExists(pluginDir)) {
    return makeResult(
      'warn',
      pluginDir,
      'Плагин LuaTools не установлен — CDP-порт 8080 не откроется. Откройте LuaTools и установите плагин.',
    );
  }
  const frontend = path.join(pluginDir, 'public', 'luatools.js');
  if (!fileExists(frontend)) {
    return makeResult('warn', pluginDir, 'Папка плагина есть, но luatools.js не найден.');
  }
  return makeResult('ok', pluginDir, '');
}

function junctionExists(root) {
  if (!root) return false;
  try {
    return fs.existsSync(path.join(root, '.cef-enable-remote-debugging'));
  } catch {
    return false;
  }
}

function isSteamRunning() {
  const out = runPowerShell(
    "(Get-Process steam -ErrorAction SilentlyContinue | Measure-Object).Count",
  );
  return out.trim() === '1';
}

async function detectCdp(steam) {
  let targets = null;
  try {
    targets = await listTargets(3000);
  } catch {}

  const root = steam && steam.status === 'ok' ? steam.value : null;
  const junction = junctionExists(root);
  const running = isSteamRunning();

  if (Array.isArray(targets)) {
    return makeResult('ok', String(targets.length), '');
  }

  if (!root) {
    return makeResult('fail', '', 'Порт 8080 недоступен: Steam не найден.');
  }

  if (!junction) {
    return makeResult(
      'fail',
      '',
      'Порт 8080 закрыт: рядом с steam.exe нет папки .cef-enable-remote-debugging. ' +
        'Установите плагин через LuaTools и перезапустите Steam.',
    );
  }

  if (!running) {
    return makeResult(
      'warn',
      '',
      'Порт 8080 закрыт: Steam не запущен. Запустите Steam — инжект заработает.',
    );
  }

  return makeResult(
    'warn',
    '',
    'Порт 8080 не отвечает, хотя Steam запущен. Перезапустите Steam, чтобы подхватился junction.',
  );
}

function detectStPlugIn(steam) {
  if (!steam || steam.status !== 'ok') {
    return makeResult('fail', '', 'Папка stplug-in недоступна: Steam не найден.');
  }
  const dir = path.join(steam.value, 'config', 'stplug-in');
  if (!fileExists(dir)) {
    return makeResult('warn', dir, 'Папки stplug-in нет — игр из LuaTools не найдено.');
  }
  let count = 0;
  try {
    count = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.lua')).length;
  } catch {}
  if (count === 0) {
    return makeResult('warn', dir, 'Папка пуста — ни одной игры из LuaTools.');
  }
  return makeResult('ok', dir, String(count));
}

function detectAppList() {
  const appData = process.env.APPDATA || '';
  const file = appData ? path.join(appData, 'LuaToolsGui', 'steam-applist.json') : '';
  if (!file || !fileExists(file)) {
    return makeResult(
      'warn',
      file,
      'Файл steam-applist.json не найден — названия игр будут отображаться как номера appid.',
    );
  }
  let mb = 0;
  try {
    mb = Math.round((fs.statSync(file).size / 1024 / 1024) * 10) / 10;
  } catch {}
  return makeResult('ok', file, mb + ' МБ');
}

function detectLocalConfig(steam) {
  if (!steam || steam.status !== 'ok') {
    return makeResult('fail', '', 'localconfig.vdf недоступен: Steam не найден.');
  }
  const account = activeAccount(steam.value);
  if (!account) {
    return makeResult('warn', '', 'Аккаунт Steam не определяется — войдите в Steam один раз.');
  }
  const file = path.join(steam.value, 'userdata', account, 'config', 'localconfig.vdf');
  if (!fileExists(file)) {
    return makeResult('warn', file, 'localconfig.vdf не найден — часы не прочитаются.');
  }
  let playtime = 0;
  try {
    const text = fs.readFileSync(file, 'utf8');
    playtime = (text.match(/"Playtime"/g) || []).length;
  } catch {
    return makeResult('warn', file, 'localconfig.vdf не читается — часы не прочитаются.');
  }
  if (playtime === 0) {
    return makeResult('warn', file, 'Записей Playtime нет — часы не найдутся.');
  }
  return makeResult('ok', file, account + ' · ' + playtime + ' записей');
}

function overallStatus(report) {
  if (report.steam.status === 'fail' || report.luaTools.status === 'fail') return 'fail';
  if (
    report.cdp.status === 'fail' ||
    report.stPlugIn.status !== 'ok' ||
    report.localConfig.status !== 'ok'
  ) {
    return 'warn';
  }
  return 'ok';
}

async function detect(options) {
  const opts = options || {};
  const cfg = opts.config || null;
  const steam = detectSteam(cfg && cfg.steamPath ? cfg.steamPath : null);
  const luaTools = detectLuaTools();
  const plugin = detectPlugin(luaTools);
  const cdp = await detectCdp(steam);
  const stPlugIn = detectStPlugIn(steam);
  const appList = detectAppList();
  const localConfig = detectLocalConfig(steam);

  const report = {
    steam,
    luaTools,
    plugin,
    cdp,
    stPlugIn,
    appList,
    localConfig,
    releases: LUA_TOOLS_RELEASES,
  };
  report.overall = overallStatus(report);
  return report;
}

const STATUS_LABEL = { ok: 'OK', warn: 'ВНИМ', fail: 'НЕТ' };

function formatReport(report) {
  const rows = [
    ['Steam', report.steam],
    ['LuaTools', report.luaTools],
    ['Плагин', report.plugin],
    ['CDP :8080', report.cdp],
    ['stplug-in', report.stPlugIn],
    ['Апплист', report.appList],
    ['localconfig', report.localConfig],
  ];

  const lines = [];
  for (const [label, item] of rows) {
    const tag = (STATUS_LABEL[item.status] || item.status).padEnd(5);
    const detail = item.value || '';
    lines.push(` ${tag}  ${label.padEnd(11)} ${detail}`);
    if (item.message) lines.push(`       ${' '.repeat(11)} ${item.message}`);
  }
  return lines.join('\n');
}

module.exports = {
  detect,
  formatReport,
  detectSteam,
  detectLuaTools,
  detectCdp,
  LUA_TOOLS_RELEASES,
};
