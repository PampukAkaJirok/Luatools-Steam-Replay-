'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const BUNDLE = path.join(DIST, 'bundle.js');
const BLOB = path.join(DIST, 'sea-prep.blob');
const EXE = path.join(DIST, 'luatools-replay.exe');
const SEA_CONFIG = path.join(DIST, 'sea-config.json');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function step(name) {
  console.log('\n> ' + name);
}

function regenerateEmbeddedLib() {
  const src = fs.readFileSync(path.join(ROOT, 'injected', 'replay.js'), 'utf8');
  const out = path.join(ROOT, 'src', 'embedded-lib.js');
  fs.writeFileSync(out, 'module.exports = ' + JSON.stringify(src) + ';\n', 'utf8');
  console.log('  embedded-lib.js: ' + fs.statSync(out).size + ' B');
}

function regenerateEmbeddedUi() {
  const src = fs.readFileSync(path.join(ROOT, 'injected', 'installer.html'), 'utf8');
  const out = path.join(ROOT, 'src', 'embedded-ui.js');
  fs.writeFileSync(out, 'module.exports = ' + JSON.stringify(src) + ';\n', 'utf8');
  console.log('  embedded-ui.js: ' + fs.statSync(out).size + ' B');
}

async function bundle() {
  const esbuild = require('esbuild');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'cli.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: BUNDLE,
    logLevel: 'warning',
    legalComments: 'none',
  });
  console.log('  bundle.js: ' + Math.round(fs.statSync(BUNDLE).size / 1024) + ' KB');
}

function makeSeaConfig() {
  const cfg = {
    main: BUNDLE,
    output: BLOB,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets: {},
  };
  fs.writeFileSync(SEA_CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
}

function buildBlob() {
  execSync(`node --experimental-sea-config "${SEA_CONFIG}"`, {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: 120000,
  });
  console.log('  blob: ' + Math.round(fs.statSync(BLOB).size / 1024) + ' KB');
}

function copyNode() {
  fs.copyFileSync(process.execPath, EXE);
  console.log('  exe: ' + Math.round(fs.statSync(EXE).size / 1024) + ' KB (node ' + process.version + ')');
}

function injectBlob() {
  execSync(
    `npx --no-install postject "${EXE}" NODE_SEA_BLOB "${BLOB}" --sentinel-fuse ${FUSE}`,
    {
      cwd: ROOT,
      stdio: 'inherit',
      timeout: 120000,
    },
  );
}

function verify() {
  const out = execSync(`"${EXE}" --version`, {
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  }).trim();
  console.log('  запускается: ' + out);

  const help = execSync(`"${EXE}" --help`, {
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  if (!help.includes('luatools-replay')) throw new Error('help output looks wrong');
  console.log('  --help: ok');
}

async function main() {
  console.log('luatools-replay build');
  console.log('node ' + process.version + ' -> ' + EXE);

  fs.mkdirSync(DIST, { recursive: true });

  step('встраивание рендерера');
  regenerateEmbeddedLib();

  step('встраивание страницы установщика');
  regenerateEmbeddedUi();

  step('бандлинг (esbuild)');
  await bundle();

  step('sea-config');
  makeSeaConfig();

  step('генерация blob');
  buildBlob();

  step('копирование node.exe');
  copyNode();

  step('внедрение blob (postject)');
  injectBlob();

  step('проверка');
  verify();

  console.log('\nГотово: ' + EXE);
  console.log('Размер: ' + Math.round(fs.statSync(EXE).size / 1024 / 1024 * 10) / 10 + ' МБ');
}

main().catch((err) => {
  console.error('\nСБОЙ: ' + err.message);
  process.exit(1);
});
