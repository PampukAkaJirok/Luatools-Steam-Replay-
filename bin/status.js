'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { listTargets, Session, findTarget } = require('../src/cdp');

const OUT = process.argv[2] || path.join(__dirname, '..', 'replay-shot.png');

const STATUS_EXPR = `(function () {
  var el = document.getElementById('luatools-replay-section');
  if (!el) return { present: false, href: location.href };
  var rows = el.querySelectorAll('.ltr-row').length;
  var chain = [];
  for (var cur = el; cur && cur !== document.body && chain.length < 6; cur = cur.parentElement) {
    chain.push(cur.tagName.toLowerCase() + (cur.id ? '#' + cur.id : '') +
      (typeof cur.className === 'string' && cur.className ? '.' + cur.className.split(/\\s+/)[0] : ''));
  }
  return {
    present: true,
    href: location.href,
    connected: el.isConnected,
    rows: rows,
    heading: (el.querySelector('.ltr-title') || {}).textContent || '',
    summary: Array.prototype.map.call(
      el.querySelectorAll('.ltr-stat'),
      function (s) { return s.textContent; }
    ),
    firstRows: Array.prototype.slice.call(el.querySelectorAll('.ltr-row'), 0, 4)
      .map(function (r) { return r.textContent.replace(/\\s+/g, ' ').trim(); }),
    styleInjected: !!document.getElementById('luatools-replay-style'),
    chain: chain,
    nextSiblingText: el.nextElementSibling
      ? (el.nextElementSibling.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60)
      : null,
  };
})()`;

async function main() {
  const targets = await listTargets();
  const target =
    findTarget(targets, (t) => /replay/i.test(t.url || '')) ||
    findTarget(targets, (t) => t.url && t.url.includes('store.steampowered.com'));

  if (!target) {
    console.error('No store/Replay tab found.');
    process.exit(1);
  }

  const session = new Session(target.webSocketDebuggerUrl);
  try {
    const status = await session.evaluate(STATUS_EXPR);
    console.log(JSON.stringify(status, null, 2));

    if (!status.present) {
      console.error('\nsection is NOT present -- run `node src/main.js --once` first.');
      process.exitCode = 1;
      return;
    }

    const scrolled = await session.evaluate(
      `(function(){` +
        ` var el = document.getElementById('luatools-replay-section');` +
        ` if (!el) return { ok:false, scrollY: window.scrollY };` +
        ` var before = window.scrollY;` +
        ` el.scrollIntoView({ block:'start', behavior:'instant' });` +
        ` var after = window.scrollY;` +
        ` var r = el.getBoundingClientRect();` +
        ` return { ok:true, before:before, after:after, top:Math.round(r.top),` +
        `          height:Math.round(r.height), width:Math.round(r.width) };` +
        `})()`,
    );
    console.log('scroll   :', JSON.stringify(scrolled));
    await new Promise((r) => setTimeout(r, 500));

    await session.send('Page.enable');

    const focusSteamWindow = () => {
      const script = [
        "Add-Type -Name S -Namespace C -MemberDefinition '",
        '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);',
        '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
        "'",
        "Add-Type -Name E -Namespace C -MemberDefinition '",
        'public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);',
        '[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc p, IntPtr l);',
        '[DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int m);',
        '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
        "'",
        '$script:found = [IntPtr]::Zero',
        '$cb = { param($h, $l) if ([C.E]::IsWindowVisible($h)) { $sb = New-Object System.Text.StringBuilder 256; [void][C.E]::GetWindowText($h, $sb, 256); if ($sb.ToString() -eq "Steam") { $script:found = $h; return $false } }; return $true }',
        '[void][C.E]::EnumWindows($cb, [IntPtr]::Zero)',
        'if ($script:found -eq [IntPtr]::Zero) { exit 1 }',
        '[void][C.S]::ShowWindow($script:found, 6)',
        'Start-Sleep -Milliseconds 400',
        '[void][C.S]::ShowWindow($script:found, 9)',
        'Start-Sleep -Milliseconds 400',
        '[void][C.S]::SetForegroundWindow($script:found)',
      ].join('\n');
      try {
        const encoded = Buffer.from(script, 'utf16le').toString('base64');
        execSync('powershell -NoProfile -NonInteractive -EncodedCommand ' + encoded, {
          encoding: 'utf8',
          timeout: 15000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {}
    };

    let vis = await session.evaluate(
      "JSON.stringify({vis:document.visibilityState, hidden:document.hidden})",
    );
    console.log('page    :', vis);

    if (JSON.parse(vis).hidden) {
      focusSteamWindow();
      await new Promise((r) => setTimeout(r, 1500));
      vis = await session.evaluate(
        "JSON.stringify({vis:document.visibilityState, hidden:document.hidden})",
      );
      console.log('page    :', vis, '(после фокуса)');
    }

    const hidden = JSON.parse(vis).hidden;
    if (hidden) {
      console.log('shot    : окно Steam свёрнуто — скриншот пропущен');
      console.log('\nDOM подтверждён, кадр не нужен.');
      return;
    }

    const attempts = [
      { format: 'png' },
      { format: 'png', fromSurface: false },
      { format: 'jpeg', quality: 70, fromSurface: false },
    ];

    let shot = null;
    for (let i = 0; i < attempts.length; i++) {
      try {
        shot = await session.send('Page.captureScreenshot', attempts[i], 15000);
        console.log('shot    : вариант ' + (i + 1) + ' сработал');
        break;
      } catch (err) {
        if (i === attempts.length - 1) {
          console.log('shot    : не удалось (' + err.message.slice(0, 60) + ')');
          return;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
    console.log('\nscreenshot ->', OUT);
  } finally {
    session.close();
  }
}

main().catch((err) => {
  console.error('status failed:', err.message);
  process.exit(1);
});
