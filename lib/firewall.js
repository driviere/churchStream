'use strict';
// Windows Firewall: let phones and tablets reach ChurchStream. Windows asks once, the first time
// ChurchStream starts; after "Cancel" it keeps a rule that blocks ChurchStream and never asks
// again, and "Allow" may cover only Private networks while the church Wi-Fi is set to Public.
// allow() removes such blocking rules and allows devices on the same network. Windows asks for
// an administrator's permission first.
const { execFile } = require('child_process');

const RULE = 'ChurchStream (phones and tablets)';
const CANCELLED = 1223; // Windows' own code for "the user said no"

const quote = (s) => `'${String(s).replace(/['‘’‚‛]/g, '$&$&')}'`; // PowerShell also ends strings at curly quotes
const encode = (s) => Buffer.from(s, 'utf16le').toString('base64');

// Runs as administrator.
function ruleScript(exe) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    `  $exe = ${quote(exe)}`,
    // One rule at a time: with nothing found, nothing is removed.
    '  $mine = @(Get-NetFirewallApplicationFilter | Where-Object { [Environment]::ExpandEnvironmentVariables([string]$_.Program) -ieq $exe })',
    '  foreach ($f in $mine) {',
    '    $rule = Get-NetFirewallRule -AssociatedNetFirewallApplicationFilter $f',
    "    if ($rule -and $rule.Direction -eq 'Inbound' -and $rule.Action -eq 'Block') { Remove-NetFirewallRule -Name $rule.Name }",
    '  }',
    `  Get-NetFirewallRule -DisplayName ${quote(RULE)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule`,
    `  New-NetFirewallRule -DisplayName ${quote(RULE)} -Direction Inbound -Action Allow -Program $exe -Protocol TCP -Profile Any -RemoteAddress LocalSubnet | Out-Null`,
    '  exit 0',
    '} catch { exit 1 }',
  ].join('\n');
}

// Asks for permission and runs the script above.
function elevateScript(exe) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    `  $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encode(ruleScript(exe))}'`,
    `} catch { exit ${CANCELLED} }`,
    'if ($null -eq $p.ExitCode) { exit 1 }',
    'exit $p.ExitCode',
  ].join('\n');
}

function allow(exe = process.execPath, run = execFile) {
  return new Promise((resolve, reject) => {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(elevateScript(exe))], { windowsHide: true, timeout: 180000 }, (err) => {
      if (!err) return resolve({ ok: true });
      if (err.code === CANCELLED) return reject(new Error('Windows did not get permission, so nothing was changed. Try again and choose Yes (an administrator password may be needed).'));
      reject(new Error('Windows Firewall could not be changed. This computer may be managed by someone else, or use another firewall (antivirus): allow ChurchStream there.'));
    });
  });
}

module.exports = { allow, ruleScript, elevateScript, RULE };
