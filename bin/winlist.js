'use strict';

const { execSync } = require('child_process');

const script = [
  "Add-Type -Name E -Namespace C -MemberDefinition '",
  'public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);',
  '[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc p, IntPtr l);',
  '[DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int m);',
  '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
  '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
  "'",
  '$script:rows = @()',
  '$cb = { param($h, $l) if ([C.E]::IsWindowVisible($h)) { $sb = New-Object System.Text.StringBuilder 512; [void][C.E]::GetWindowText($h, $sb, 512); $t = $sb.ToString(); if ($t.Trim() -ne "") { [uint32]$wid = 0; [void][C.E]::GetWindowThreadProcessId($h, [ref]$wid); $script:rows += ("{0}|{1}|{2}" -f $wid, $h, $t) } }; return $true }',
  '[void][C.E]::EnumWindows($cb, [IntPtr]::Zero)',
  '$script:rows -join "`n"',
].join('\n');

const encoded = Buffer.from(script, 'utf16le').toString('base64');
const out = execSync('powershell -NoProfile -NonInteractive -EncodedCommand ' + encoded, {
  encoding: 'utf8',
  timeout: 15000,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});

const lines = out.split(/\r?\n/).filter(Boolean);
const procs = new Map();
try {
  for (const p of require('child_process')
    .execSync('tasklist /fo csv /nh', { encoding: 'utf8', timeout: 15000 })
    .split(/\r?\n/)) {
    const m = p.match(/^"([^"]+)","(\d+)"/);
    if (m) procs.set(m[2], m[1]);
  }
} catch {}

for (const line of lines) {
  const i = line.indexOf('|');
  const j = line.indexOf('|', i + 1);
  const pid = line.slice(0, i);
  const hwnd = line.slice(i + 1, j);
  const title = line.slice(j + 1);
  console.log((procs.get(pid) || pid).padEnd(24) + hwnd.padEnd(12) + title.slice(0, 90));
}
