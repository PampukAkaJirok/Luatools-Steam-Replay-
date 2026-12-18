'use strict';

const fs = require('fs');
const { steamRoot, paths } = require('./steam');
const { buildGameList } = require('./data');

function exists(f) {
  try {
    return !!f && fs.existsSync(f);
  } catch {
    return false;
  }
}

function printReport() {
  const root = steamRoot();
  if (!root) {
    console.error('Steam install not found.');
    return false;
  }

  const p = paths(root);
  console.log('steam root :', root);
  console.log('account    :', p.account || '(none)');
  console.log('stplug-in  :', p.stPlugInDir);
  console.log('localconfig:', p.localConfig || '(missing)');
  console.log('applist    :', p.steamAppList, exists(p.steamAppList) ? '' : '(missing)');
  console.log('');

  const list = buildGameList(p);
  const withHours = list.filter((g) => g.playtimeMinutes != null);
  const playedInWindow = list.filter((g) => g.playedInWindow);

  console.log(`lua games            : ${list.length}`);
  console.log(`with Steam playtime  : ${withHours.length}`);
  console.log(`played in Replay year: ${playedInWindow.length}`);
  console.log('');

  const pad = (s, n) => String(s).padEnd(n);
  console.log(pad('APPID', 10) + pad('HOURS', 8) + pad('LAST PLAYED', 13) + 'NAME');
  for (const g of list) {
    const hours = g.playtimeHours == null ? '—' : g.playtimeHours;
    const last = g.lastPlayed ? new Date(g.lastPlayed * 1000).toISOString().slice(0, 10) : '—';
    console.log(pad(g.appId, 10) + pad(hours, 8) + pad(last, 13) + g.name);
  }
  return true;
}

module.exports = { printReport };
