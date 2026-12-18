'use strict';

const { execSync } = require('child_process');
const { listTargets, Session, findTarget } = require('../src/cdp');

const script = [
  "Add-Type -Name S -Namespace C -MemberDefinition '",
  '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);',
  '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
  '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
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
  'if ($script:found -eq [IntPtr]::Zero) { "NOT FOUND"; exit 1 }',
  '[void][C.S]::ShowWindow($script:found, 6)',
  'Start-Sleep -Milliseconds 400',
  '[void][C.S]::ShowWindow($script:found, 9)',
  'Start-Sleep -Milliseconds 400',
  '[void][C.S]::SetForegroundWindow($script:found)',
  'Start-Sleep -Milliseconds 400',
  '"foreground_is_steam=" + ([C.S]::GetForegroundWindow() -eq $script:found)',
].join('\n');

function run(scriptText) {
  const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
  return execSync('powershell -NoProfile -NonInteractive -EncodedCommand ' + encoded, {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function hidden() {
  const targets = await listTargets();
  const t =
    findTarget(targets, (x) => /replay/i.test(x.url || '')) ||
    findTarget(targets, (x) => x.url && x.url.includes('store.steampowered.com'));
  if (!t) return 'no-tab';
  const s = new Session(t.webSocketDebuggerUrl);
  try {
    return await s.evaluate("document.visibilityState + '/' + document.hidden");
  } finally {
    s.close();
  }
}

async function main() {
  console.log('before : ' + (await hidden()));
  try {
    console.log(run(script));
  } catch (err) {
    console.log('focus failed: ' + err.message.slice(0, 300));
    if (err.stdout) console.log(err.stdout);
  }
  await new Promise((r) => setTimeout(r, 800));
  console.log('after  : ' + (await hidden()));
}

main().catch((e) => {
  console.error('fatal', e.message);
  process.exit(1);
});
