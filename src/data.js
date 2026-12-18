'use strict';

const fs = require('fs');
const path = require('path');
const vdf = require('./vdf');

function appIdFromFileName(file) {
  const stem = path.basename(file, path.extname(file));
  const m = stem.match(/^\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

function enumerateInstalledLua(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.toLowerCase().endsWith('.lua')) continue;
    const appId = appIdFromFileName(file);
    if (appId) out.push({ appId, file: path.join(dir, file) });
  }
  return out;
}

let appListCache = null;
function loadAppList(file) {
  if (appListCache) return appListCache;
  appListCache = new Map();
  if (!file || !fs.existsSync(file)) return appListCache;

  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));

    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (entry && entry.appid != null) appListCache.set(Number(entry.appid), entry.name || '');
      }
    } else if (raw && Array.isArray(raw.applist && raw.applist.apps)) {
      for (const entry of raw.applist.apps) {
        if (entry && entry.appid != null) appListCache.set(Number(entry.appid), entry.name || '');
      }
    } else if (raw && typeof raw === 'object') {
      for (const [key, value] of Object.entries(raw)) {
        const appId = Number(key);
        if (Number.isFinite(appId) && typeof value === 'string') appListCache.set(appId, value);
      }
    }
  } catch {}
  return appListCache;
}

function loadPlaytime(localConfigFile) {
  const out = new Map();
  if (!localConfigFile || !fs.existsSync(localConfigFile)) return out;

  let tree;
  try {
    tree = vdf.parse(fs.readFileSync(localConfigFile, 'utf8'));
  } catch {
    return out;
  }

  const apps =
    tree &&
    tree.UserLocalConfigStore &&
    tree.UserLocalConfigStore.Software &&
    tree.UserLocalConfigStore.Software.Valve &&
    tree.UserLocalConfigStore.Software.Valve.Steam &&
    tree.UserLocalConfigStore.Software.Valve.Steam.apps;

  if (!apps || typeof apps !== 'object') return out;

  for (const [key, value] of Object.entries(apps)) {
    const appId = Number(key);
    if (!appId || !value || typeof value !== 'object') continue;
    const entry = {};
    const minutes = Number(value.Playtime);
    if (Number.isFinite(minutes)) entry.playtimeMinutes = minutes;
    const last = Number(value.LastPlayed);
    if (Number.isFinite(last)) entry.lastPlayed = last;
    if (entry.playtimeMinutes !== undefined || entry.lastPlayed !== undefined) {
      out.set(appId, entry);
    }
  }
  return out;
}

function buildGameList(p, opts = {}) {
  const names = loadAppList(p.steamAppList);
  const playtime = loadPlaytime(p.localConfig);

  const year = opts.year || new Date().getFullYear();
  const now = opts.now !== undefined ? opts.now : Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(Date.UTC(year, 0, 1) / 1000);
  const windowEnd = Math.min(Math.floor(Date.UTC(year + 1, 0, 1) / 1000) - 1, now);

  const list = [];
  for (const { appId } of enumerateInstalledLua(p.stPlugInDir)) {
    const stats = playtime.get(appId) || {};
    const minutes = stats.playtimeMinutes;
    const lastPlayed = stats.lastPlayed;
    list.push({
      appId,
      name: names.get(appId) || String(appId),
      playtimeMinutes: minutes === undefined ? null : minutes,
      playtimeHours: minutes === undefined ? null : Math.round((minutes / 60) * 10) / 10,
      lastPlayed: lastPlayed || null,
      playedInWindow:
        lastPlayed !== undefined && lastPlayed >= windowStart && lastPlayed <= windowEnd,
      hasStats: minutes !== undefined,
    });
  }

  list.sort((a, b) => {
    const am = a.playtimeMinutes;
    const bm = b.playtimeMinutes;
    if (am == null && bm == null) return a.name.localeCompare(b.name);
    if (am == null) return 1;
    if (bm == null) return -1;
    if (bm !== am) return bm - am;
    return a.name.localeCompare(b.name);
  });

  return list;
}

module.exports = {
  appIdFromFileName,
  enumerateInstalledLua,
  loadAppList,
  loadPlaytime,
  buildGameList,
};
