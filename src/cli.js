'use strict';

const config = require('./config');
const { detect, formatReport } = require('./detect');
const { printReport } = require('./report');
const { install, uninstall } = require('./setup');
const { start, runOnce } = require('./main');
const { hideConsole, showConsole } = require('./winconsole');
const installer = require('./installer');

function printHelp() {
  console.log(`
luatools-replay — игры из LuaTools с часами на странице Steam Replay

Использование:
  luatools-replay.exe              запуск (окно установщика в Steam при первом запуске)
  luatools-replay.exe --gui        установщик в Steam принудительно
  luatools-replay.exe --console    консольный мастер вместо окна в Steam
  luatools-replay.exe --install    пройти мастер заново (консоль)
  luatools-replay.exe --autostart  вместе с --install: включить автозагрузку
  luatools-replay.exe --no-autostart вместе с --install: выключить автозагрузку
  luatools-replay.exe --dir <путь> папка для установки (с --install)
  luatools-replay.exe --status     проверить окружение
  luatools-replay.exe --report     таблица игр и часов
  luatools-replay.exe --once       один проход инжекта
  luatools-replay.exe --uninstall  удалить ярлыки и автозапуск (консоль)
  luatools-replay.exe --gui --uninstall удаление через окно в Steam
  luatools-replay.exe --hidden     запуск без окна консоли
  luatools-replay.exe --yes        не задавать вопросов (ответы по умолчанию)
  luatools-replay.exe --verbose    подробный вывод
  luatools-replay.exe --live       живой статус в консоли (принудительно)
  luatools-replay.exe --help       эта справка
`);
}

async function showStatus() {
  const cfg = config.load();
  const report = await detect({ config: cfg });
  console.log('');
  console.log(formatReport(report));
  console.log('');
  console.log('  overall : ' + report.overall);
  if (cfg) {
    console.log('  конфиг  : ' + config.file());
    console.log('  автозапуск: ' + (cfg.autostart ? 'включён' : 'выключен'));
  } else {
    console.log('  конфиг  : не создан (запустите --install)');
  }
  console.log('');
  return report.overall !== 'fail';
}

async function doOnce() {
  const result = await runOnce();
  if (result.ok) {
    console.log('render: ' + result.status);
    return true;
  }
  if (result.reason === 'no-replay-tab') {
    console.log('нет вкладки Replay — откройте итоги Steam в клиенте Steam');
    return true;
  }
  if (result.reason === 'steam-not-found') {
    console.error('Steam не найден');
    return false;
  }
  console.error('CDP недоступен: ' + (result.error || result.reason));
  return false;
}

async function main() {
  const args = process.argv.slice(2);
  const has = (f) => args.indexOf(f) !== -1;

  const KNOWN = [
    '--help', '-h', '--version', '-v', '--hidden', '--yes', '-y', '--dir',
    '--uninstall', '--remove', '--install', '--setup',
    '--status', '--report', '--once', '--verbose', '--live',
    '--autostart', '--no-autostart',
    '--gui', '--console',
  ];
  const unknown = args.filter((a) => a.startsWith('-') && KNOWN.indexOf(a) === -1);
  if (unknown.length) {
    console.error('неизвестный флаг: ' + unknown.join(', '));
    printHelp();
    return 1;
  }

  if (has('--help') || has('-h')) {
    printHelp();
    return 0;
  }

  if (has('--version') || has('-v')) {
    console.log('luatools-replay 1.0.0');
    return 0;
  }

  if (has('--hidden')) hideConsole();

  const yes = has('--yes') || has('-y');
  const dirIdx = args.indexOf('--dir');
  const dir = dirIdx !== -1 ? args[dirIdx + 1] : null;
  if (dirIdx !== -1 && !dir) {
    console.error('--dir требует путь после себя');
    return 1;
  }

  const autostart = has('--autostart') ? true : has('--no-autostart') ? false : undefined;

  if (has('--uninstall') || has('--remove')) {
    if (has('--gui')) return await installer.start('uninstall');
    await uninstall({ yes: yes });
    return 0;
  }

  if (has('--install') || has('--setup')) {
    if (has('--gui')) return await installer.start('install');
    const res = await install({ yes: yes, dir: dir, autostart: autostart });
    return res.ok ? 0 : 1;
  }

  if (has('--status')) {
    return (await showStatus()) ? 0 : 1;
  }

  if (has('--report')) {
    return printReport() ? 0 : 1;
  }

  if (has('--once')) {
    return (await doOnce()) ? 0 : 1;
  }

  const cfg = config.load();
  if (has('--gui')) {
    return await installer.start('install');
  }
  if (!cfg) {
    if (has('--console')) {
      const res = await install({ yes: yes, autostart: autostart });
      return res.ok ? 0 : 1;
    }
    return await installer.start('install');
  }

  await start();
  return 0;
}

main()
  .then((code) => {
    if (typeof code === 'number' && code !== 0) process.exitCode = code;
  })
  .catch((err) => {
    config.log('fatal: ' + err.message);
    console.error('fatal:', err.message);
    process.exitCode = 1;
  });
