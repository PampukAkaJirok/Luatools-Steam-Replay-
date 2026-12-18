'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const STEAMID64_BASE = 76561197960265728n;

function accountIdFromSteamId64(value) {
  try {
    return BigInt(String(value).trim()) - STEAMID64_BASE;
  } catch {
    return null;
  }
}

function fromRegistry() {
  const keys = ['HKCU\\Software\\Valve\\Steam', 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam'];
  for (const key of keys) {
    try {
      const out = execSync(`reg query "${key}" /v SteamPath`, {
        encoding: 'latin1',
        timeout: 5000,
        windowsHide: true,
      });
      const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/i);
      if (m) return normalize(m[1].trim());
    } catch {}
  }
  return null;
}

function fromRunningProcess() {
  try {
    const out = execSync(
      'powershell -NoProfile -Command "(Get-Process steam -ErrorAction SilentlyContinue | Select-Object -First 1).Path"',
      { encoding: 'utf8', timeout: 8000, windowsHide: true },
    ).trim();
    if (out && fs.existsSync(out)) return normalize(path.dirname(out));
  } catch {}
  return null;
}

function normalize(p) {
  return path.normalize(String(p).replace(/\//g, '\\'));
}

function steamRoot(preferred) {
  if (preferred) {
    const p = normalize(preferred);
    if (fs.existsSync(path.join(p, 'steam.exe'))) return p;
  }

  const candidates = [
    fromRegistry(),
    fromRunningProcess(),
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'steam.exe'))) return dir;
  }

  for (let code = 67; code <= 90; code++) {
    const dir = String.fromCharCode(code) + ':\\Steam';
    if (fs.existsSync(path.join(dir, 'steam.exe'))) return dir;
  }
  return null;
}

function activeAccount(root) {
  const ud = path.join(root, 'userdata');
  const folders = fs.existsSync(ud)
    ? fs.readdirSync(ud).filter((d) => /^\d+$/.test(d))
    : [];

  let steamId64 = null;
  let best = null;
  const usersFile = path.join(root, 'config', 'loginusers.vdf');
  if (fs.existsSync(usersFile)) {
    const tree = require('./vdf').parseFile(usersFile);
    const users = tree && tree.users;
    if (users && typeof users === 'object') {
      for (const [id, info] of Object.entries(users)) {
        if (!info || typeof info !== 'object') continue;
        const auto = String(info.AutoLogin) === '1';
        const ts = Number(info.timestamp) || 0;
        if (!best || (auto && !best.auto) || (auto === best.auto && ts > best.ts)) {
          best = { auto, ts, id };
        }
      }
      if (best) steamId64 = best.id;
    }
  }

  if (steamId64) {
    const account = accountIdFromSteamId64(steamId64);
    if (account !== null && folders.includes(String(account))) return String(account);
  }

  let newest = null;
  for (const folder of folders) {
    const file = path.join(ud, folder, 'config', 'localconfig.vdf');
    if (!fs.existsSync(file)) continue;
    const mtime = fs.statSync(file).mtimeMs;
    if (!newest || mtime > newest.mtime) newest = { folder, mtime };
  }
  return newest ? newest.folder : null;
}

function paths(root) {
  const account = activeAccount(root);
  return {
    root,
    account,
    stPlugInDir: path.join(root, 'config', 'stplug-in'),
    depotCacheDir: path.join(root, 'depotcache'),
    steamappsDir: path.join(root, 'steamapps'),
    localConfig: account ? path.join(root, 'userdata', account, 'config', 'localconfig.vdf') : null,
    steamAppList: path.join(process.env.APPDATA || '', 'LuaToolsGui', 'steam-applist.json'),
    pluginFrontend: path.join(process.env.APPDATA || '', 'LuaToolsGui', 'plugin'),
  };
}

module.exports = { steamRoot, paths, activeAccount, accountIdFromSteamId64, normalize };
