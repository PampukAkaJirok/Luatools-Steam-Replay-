'use strict';

const { execSync } = require('child_process');

function showWindow(cmd) {
  if (process.platform !== 'win32') return;
  const script = [
    "Add-Type -Name W -Namespace C -MemberDefinition '",
    '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();',
    '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);',
    "'",
    '[C.W]::ShowWindow([C.W]::GetConsoleWindow(), ' + cmd + ')',
  ].join('\n');

  try {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execSync('powershell -NoProfile -NonInteractive -EncodedCommand ' + encoded, {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      stdio: 'ignore',
    });
  } catch {}
}

function hideConsole() {
  showWindow(0);
}

function showConsole() {
  showWindow(5);
}

module.exports = { hideConsole, showConsole };
