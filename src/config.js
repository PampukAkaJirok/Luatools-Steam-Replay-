'use strict';

const fs = require('fs');
const path = require('path');

function dir() {
  const base =
    process.env.APPDATA ||
    path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  return path.join(base, 'luatools-replay');
}

function file() {
  return path.join(dir(), 'config.json');
}

function logFile() {
  return path.join(dir(), 'luatools-replay.log');
}

function load() {
  try {
    const raw = fs.readFileSync(file(), 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function save(cfg) {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

function log(msg) {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    fs.appendFileSync(logFile(), `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {}
}

module.exports = { dir, file, logFile, load, save, log };
