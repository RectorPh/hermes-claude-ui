@echo off
rem Claude Switcher for Windows - double-click to install or update.
rem The PowerShell app is embedded below the CS-PS1 marker line.
setlocal
set "CS_SETUP=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:CS_SETUP,[Text.Encoding]::UTF8); $m='#'+'#CS-PS1#'+'#'; $s=$t.Substring($t.IndexOf($m)); $f=Join-Path $env:TEMP 'ClaudeSwitcher-setup.ps1'; [IO.File]::WriteAllText($f,$s,(New-Object Text.UTF8Encoding $true)); & $f -Install %*; exit $LASTEXITCODE"
if errorlevel 1 pause
exit /b
##CS-PS1##
#Requires -Version 5.1
<#
Claude Switcher for Windows - a tray app to use several Claude Code logins and watch plan usage.

Each account is its own Claude Code config folder:
  %USERPROFILE%\.claude          -> "default"
  %USERPROFILE%\.claude-<name>   -> "<name>"
Switching sets the user environment variable CLAUDE_CONFIG_DIR (removed for "default"), so every
terminal or VS Code window opened afterwards uses that login. When Hermes Agent is installed it also
sets the claude_config_dir setting of the Claude Subscription DirectSDK plugin, which Hermes reads on
every request, so a running Hermes follows the switch without a restart.

Usage comes from Claude Code's own get_usage control request, with ANTHROPIC_BASE_URL pointed at a
closed local port, so no model request can leave the machine. This script never reads a token.

Modes:
  (no args)                                   run the tray app
  -Install [-Quiet]                           install to %LOCALAPPDATA%\ClaudeSwitcher, start with Windows
  -Cmd list [-Usage]                          JSON list of accounts
  -Cmd switch|add|relogin|remove -Name <n>    account actions
  -Cmd auto                                   list with usage; leave the active account if near its limit
  -Cmd settings [-Name key -Value v]          auto_switch on|off, threshold 50-100, primary <name>|*
  -Cmd probe -Name <n>                        raw usage probe (debug)
  -Snapshot <png> [-Theme dark|light]         render the panel with sample data (test)
#>
param(
    [switch]$Install,
    [switch]$Quiet,
    [string]$Cmd = '',
    [string]$Name = '',
    [string]$Value = '',
    [switch]$Usage,
    [string]$Snapshot = '',
    [string]$Theme = ''
)

Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

$script:HomeDir = [Environment]::GetFolderPath('UserProfile')
$script:DefaultDir = Join-Path $script:HomeDir '.claude'
$script:StateDir = Join-Path $env:APPDATA 'ClaudeSwitcher'
$script:SettingsFile = Join-Path $script:StateDir 'settings.json'
$script:CacheFile = Join-Path $script:StateDir 'cache.json'
$script:LogFile = Join-Path $script:StateDir 'tray.log'
$script:InstallDir = Join-Path $env:LOCALAPPDATA 'ClaudeSwitcher'
$script:NameRe = '^[a-z0-9][a-z0-9_-]{0,30}$'
$script:Utf8 = New-Object Text.UTF8Encoding $false
$script:HermesKey = 'plugins.entries.claude-subscription-directsdk-experimental.settings.claude_config_dir'

# ============================================================ helpers

function Same-Path([string]$a, [string]$b) {
    if (-not $a -or -not $b) { return $false }
    try {
        $x = [IO.Path]::GetFullPath($a).TrimEnd('\').ToLowerInvariant()
        $y = [IO.Path]::GetFullPath($b).TrimEnd('\').ToLowerInvariant()
        return $x -eq $y
    } catch { return $false }
}

function Write-Log([string]$msg) {
    try {
        New-Item -ItemType Directory -Force -Path $script:StateDir | Out-Null
        if ((Test-Path $script:LogFile) -and (Get-Item $script:LogFile).Length -gt 512KB) { Remove-Item $script:LogFile -Force }
        Add-Content -Path $script:LogFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $msg) -Encoding UTF8
    } catch {}
}

function Quote-Arg([string]$a) {
    if ($a -eq '') { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append('"')
    $bs = 0
    foreach ($c in $a.ToCharArray()) {
        if ($c -eq [char]'\') { $bs++ }
        elseif ($c -eq [char]'"') { [void]$sb.Append('\' * ($bs * 2 + 1)); [void]$sb.Append('"'); $bs = 0 }
        else { if ($bs) { [void]$sb.Append('\' * $bs); $bs = 0 }; [void]$sb.Append($c) }
    }
    [void]$sb.Append('\' * ($bs * 2))
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Parse-JsonObject([string]$text) {
    if (-not $text) { return $null }
    $i = $text.IndexOf('{'); $j = $text.LastIndexOf('}')
    if ($i -lt 0 -or $j -le $i) { return $null }
    try { return ($text.Substring($i, $j - $i + 1) | ConvertFrom-Json) } catch { return $null }
}

function Save-Json([string]$path, $obj) {
    New-Item -ItemType Directory -Force -Path $script:StateDir | Out-Null
    [IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 8), $script:Utf8)
}

# ============================================================ settings and cache

function Load-Settings {
    $s = [ordered]@{ auto_switch = $false; threshold = 95; primary = '' }
    if (Test-Path $script:SettingsFile) {
        try {
            $d = [IO.File]::ReadAllText($script:SettingsFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
            foreach ($k in @('auto_switch', 'threshold', 'primary')) {
                if ($d.PSObject.Properties[$k]) { $s[$k] = $d.$k }
            }
        } catch {}
    }
    $s.auto_switch = [bool]$s.auto_switch
    $s.threshold = [int]$s.threshold
    if ($null -eq $s.primary) { $s.primary = '' }
    return $s
}

function Load-Cache {
    $h = @{}
    if (Test-Path $script:CacheFile) {
        try {
            $d = [IO.File]::ReadAllText($script:CacheFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
            foreach ($p in $d.PSObject.Properties) { $h[$p.Name] = $p.Value }
        } catch {}
    }
    return $h
}

# ============================================================ accounts

function Name-For([string]$dir) {
    if (Same-Path $dir $script:DefaultDir) { return 'default' }
    $leaf = Split-Path $dir -Leaf
    if ($leaf.StartsWith('.claude-')) { return $leaf.Substring(8) }
    return $dir
}

function Dir-For([string]$name) {
    if ($name -eq 'default') { return $script:DefaultDir }
    if ($name -cnotmatch $script:NameRe) { throw 'Tên chỉ dùng chữ thường a-z, số 0-9, dấu - hoặc _ (tối đa 31 ký tự).' }
    return (Join-Path $script:HomeDir ".claude-$name")
}

function Account-Dirs {
    $dirs = New-Object Collections.Generic.List[string]
    $dirs.Add($script:DefaultDir)
    $found = Get-ChildItem -LiteralPath $script:HomeDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name.StartsWith('.claude-') -and ($_.Name.Substring(8) -cmatch $script:NameRe) } |
        Sort-Object Name
    foreach ($d in $found) { $dirs.Add($d.FullName) }
    $primary = (Load-Settings).primary
    if ($primary) {
        $first = @($dirs | Where-Object { (Name-For $_) -eq $primary })
        $rest = @($dirs | Where-Object { (Name-For $_) -ne $primary })
        return @($first + $rest)
    }
    return @($dirs)
}

function Active-Dir {
    $v = [Environment]::GetEnvironmentVariable('CLAUDE_CONFIG_DIR', 'User')
    if ([string]::IsNullOrWhiteSpace($v)) { return $script:DefaultDir }
    return [Environment]::ExpandEnvironmentVariables($v.Trim())
}

# Hermes CLI: source install (%LOCALAPPDATA%\hermes\bin) or the MSIX execution alias (WindowsApps). $null = no Hermes.
function Find-Hermes {
    $override = $env:CLAUDE_SWITCHER_HERMES
    if ($override) {
        if (Test-Path -LiteralPath $override) { return $override }
        return $null
    }
    $dirs = New-Object Collections.Generic.List[string]
    $hermesHome = [Environment]::GetEnvironmentVariable('HERMES_HOME', 'User')
    if ($hermesHome) { $dirs.Add((Join-Path $hermesHome 'bin')) }
    $dirs.Add((Join-Path $env:LOCALAPPDATA 'hermes\bin'))
    $dirs.Add((Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps'))
    foreach ($scope in @('User', 'Machine')) {
        $p = [Environment]::GetEnvironmentVariable('Path', $scope)
        if ($p) { foreach ($d in $p.Split(';')) { $dirs.Add($d) } }
    }
    foreach ($d in $dirs) {
        if (-not $d) { continue }
        try {
            $d = [Environment]::ExpandEnvironmentVariables($d.Trim().Trim('"'))
            foreach ($ext in @('.exe', '.cmd')) {
                $p = Join-Path $d "hermes$ext"
                if (Test-Path -LiteralPath $p) { return $p }
            }
        } catch {}
    }
    return $null
}

function Invoke-Hermes([string]$exe, [string[]]$argv) {
    $line = (@($argv) | ForEach-Object { Quote-Arg $_ }) -join ' '
    $psi = New-Object Diagnostics.ProcessStartInfo
    if ($exe.ToLowerInvariant().EndsWith('.exe')) {
        $psi.FileName = $exe
        $psi.Arguments = $line
    } else {
        $psi.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
        $psi.Arguments = '/d /s /c "' + (Quote-Arg $exe) + ' ' + $line + '"'
    }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    $psi.WorkingDirectory = $script:HomeDir
    $p = [Diagnostics.Process]::Start($psi)
    $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
    $p.StandardInput.Close()
    if (-not $p.WaitForExit(60000)) { Stop-Tree $p.Id; return @{ code = -1; out = ''; err = 'Hermes không trả lời kịp' } }
    [void]$out.Wait(3000); [void]$err.Wait(3000)
    return @{ code = $p.ExitCode; out = ([string]$out.Result).Trim(); err = ([string]$err.Result).Trim() }
}

# Point Hermes at the login. The default folder is written out too: with the setting empty, Hermes would fall
# back to the CLAUDE_CONFIG_DIR it inherited when it started. Returns $false when Hermes is not installed.
function Set-HermesLogin([string]$dir) {
    $exe = Find-Hermes
    if (-not $exe) { return $false }
    $r = Invoke-Hermes $exe @('config', 'set', $script:HermesKey, $dir)
    if ($r.code -ne 0) { throw ('Hermes không nhận tài khoản mới: ' + ($r.err + ' ' + $r.out).Trim()) }
    $now = Invoke-Hermes $exe @('config', 'get', $script:HermesKey)
    if (-not (Same-Path $now.out $dir)) { throw "Hermes vẫn báo claude_config_dir = $($now.out)" }
    return $true
}

# Hermes first: if it refuses, nothing has changed. Returns $true when Hermes was switched as well.
function Set-Active([string]$dir) {
    $hermes = Set-HermesLogin $dir
    if (Same-Path $dir $script:DefaultDir) {
        [Environment]::SetEnvironmentVariable('CLAUDE_CONFIG_DIR', $null, 'User')
    } else {
        [Environment]::SetEnvironmentVariable('CLAUDE_CONFIG_DIR', $dir, 'User')
    }
    $now = Active-Dir
    if (-not (Same-Path $now $dir)) { throw "Windows vẫn báo CLAUDE_CONFIG_DIR = $now" }
    return $hermes
}

function Switch-Hint([bool]$hermes) {
    if ($hermes) { return 'Hermes dùng ngay từ tin nhắn tiếp theo. Terminal / VS Code: mở mới.' }
    return 'Mở terminal mới (hoặc khởi động lại VS Code) để dùng.'
}

# ============================================================ Claude Code probes

function Find-Claude {
    $override = $env:CLAUDE_SWITCHER_CLAUDE
    if ($override -and (Test-Path -LiteralPath $override -PathType Leaf)) { return $override }
    $dirs = New-Object Collections.Generic.List[string]
    $dirs.Add((Join-Path $script:HomeDir '.local\bin'))
    foreach ($scope in @('User', 'Machine')) {
        $p = [Environment]::GetEnvironmentVariable('Path', $scope)
        if ($p) { foreach ($d in $p.Split(';')) { $dirs.Add($d) } }
    }
    if ($env:Path) { foreach ($d in $env:Path.Split(';')) { $dirs.Add($d) } }
    if ($env:APPDATA) { $dirs.Add((Join-Path $env:APPDATA 'npm')) }
    foreach ($d in $dirs) {
        if (-not $d) { continue }
        try {
            $d = [Environment]::ExpandEnvironmentVariables($d.Trim().Trim('"'))
            foreach ($ext in @('.exe', '.cmd')) {
                $p = Join-Path $d "claude$ext"
                if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
            }
        } catch {}
    }
    throw 'Không tìm thấy Claude Code (lệnh claude). Cài Claude Code trước rồi bấm Làm mới.'
}

function Start-Claude([string]$configDir, [string[]]$argv, [hashtable]$extraEnv, [string]$stdinText) {
    $exe = Find-Claude
    $line = (@($argv) | ForEach-Object { Quote-Arg $_ }) -join ' '
    $psi = New-Object Diagnostics.ProcessStartInfo
    if ($exe.ToLowerInvariant().EndsWith('.exe')) {
        $psi.FileName = $exe
        $psi.Arguments = $line
    } else {
        $psi.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
        $psi.Arguments = '/d /s /c "' + (Quote-Arg $exe) + ' ' + $line + '"'
    }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    New-Item -ItemType Directory -Force -Path $script:StateDir | Out-Null
    $psi.WorkingDirectory = $script:StateDir
    foreach ($k in @('CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN',
                     'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')) {
        $psi.EnvironmentVariables.Remove($k)
    }
    # The default login lives in %USERPROFILE%\.claude + %USERPROFILE%\.claude.json only when the variable is unset.
    if (-not (Same-Path $configDir $script:DefaultDir)) { $psi.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $configDir }
    if ($extraEnv) { foreach ($k in $extraEnv.Keys) { $psi.EnvironmentVariables[$k] = [string]$extraEnv[$k] } }
    $p = [Diagnostics.Process]::Start($psi)
    $job = @{ Proc = $p; Out = $p.StandardOutput.ReadToEndAsync(); Err = $p.StandardError.ReadToEndAsync() }
    try {
        if ($stdinText) {
            $bytes = $script:Utf8.GetBytes($stdinText)
            $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
            $p.StandardInput.BaseStream.Flush()
        }
        $p.StandardInput.Close()
    } catch {}
    return $job
}

function Stop-Tree([int]$id) {
    try { & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $id /T /F 2>&1 | Out-Null } catch {}
}

function Wait-Claude($job, [datetime]$deadline) {
    $ms = [int][math]::Max(0.0, ($deadline - (Get-Date)).TotalMilliseconds)
    if (-not $job.Proc.WaitForExit($ms)) { Stop-Tree $job.Proc.Id; return $null }
    [void]$job.Out.Wait(3000)
    return $job.Out.Result
}

function Auth-Info($stdout) {
    $info = [ordered]@{ loggedIn = $false }
    $data = Parse-JsonObject $stdout
    if ($data) {
        foreach ($k in @('loggedIn', 'email', 'orgName', 'subscriptionType', 'loginExpiresAt')) {
            if ($data.PSObject.Properties[$k]) { $info[$k] = $data.$k }
        }
        $info.loggedIn = [bool]$info.loggedIn
    }
    return $info
}

function Usage-Argv {
    $mcp = Join-Path $script:StateDir 'empty-mcp.json'
    if (-not (Test-Path $mcp)) { [IO.File]::WriteAllText($mcp, '{"mcpServers":{}}', $script:Utf8) }
    return @('-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
             '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', $mcp,
             '--disable-slash-commands', '--no-session-persistence')
}

function Start-UsageProbe([string]$dir) {
    $env2 = @{ ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'; DISABLE_TELEMETRY = '1'; DISABLE_AUTOUPDATER = '1';
               DISABLE_ERROR_REPORTING = '1'; CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'; CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1' }
    $req = '{"type":"control_request","request_id":"switcher-usage","request":{"subtype":"get_usage","skip_behaviors":true}}' + "`n"
    return Start-Claude $dir (Usage-Argv) $env2 $req
}

function Parse-Usage($stdout) {
    if ($null -eq $stdout) { return @{ error = 'Claude Code không trả lời kịp' } }
    foreach ($line in ($stdout -split "`r?`n")) {
        if (-not $line.StartsWith('{')) { continue }
        $row = $null
        try { $row = $line | ConvertFrom-Json } catch { continue }
        if ($row.type -ne 'control_response') { continue }
        $resp = $row.response
        if (-not $resp -or $resp.request_id -ne 'switcher-usage') { continue }
        $limits = $null
        if ($resp.response) { $limits = $resp.response.rate_limits }
        if (-not $limits) { return @{ error = 'không có hạn mức (chưa đăng nhập?)' } }
        $r = [ordered]@{}
        foreach ($e in @($limits.limits)) {
            if (-not $e) { continue }
            if ($e.kind -eq 'session') { $r.session_pct = $e.percent; $r.session_reset = $e.resets_at }
            elseif ($e.kind -eq 'weekly_all') { $r.week_pct = $e.percent; $r.week_reset = $e.resets_at }
        }
        foreach ($pair in @(@('five_hour', 'session'), @('seven_day', 'week'))) {
            $w = $limits.($pair[0])
            if (-not $r.Contains($pair[1] + '_pct') -and $w) {
                $r[$pair[1] + '_pct'] = $w.utilization; $r[$pair[1] + '_reset'] = $w.resets_at
            }
        }
        return $r
    }
    return @{ error = 'Claude Code không trả về số liệu usage' }
}

function List-Accounts([bool]$withUsage) {
    New-Item -ItemType Directory -Force -Path $script:StateDir | Out-Null
    $dirs = Account-Dirs
    $active = Active-Dir
    $deadline = (Get-Date).AddSeconds(40)
    $authJobs = @{}
    foreach ($d in $dirs) { $authJobs[$d] = Start-Claude $d @('auth', 'status') $null $null }
    $accounts = New-Object Collections.Generic.List[object]
    foreach ($d in $dirs) {
        $info = [ordered]@{ name = (Name-For $d); dir = $d }
        $auth = Auth-Info (Wait-Claude $authJobs[$d] $deadline)
        foreach ($k in $auth.Keys) { $info[$k] = $auth[$k] }
        $info.active = Same-Path $d $active
        $accounts.Add($info)
    }
    $cache = Load-Cache
    if ($withUsage) {
        $deadline = (Get-Date).AddSeconds(35)
        $usageJobs = @{}
        foreach ($acc in $accounts) { if ($acc.loggedIn) { $usageJobs[$acc.dir] = Start-UsageProbe $acc.dir } }
        foreach ($acc in $accounts) {
            if (-not $usageJobs.ContainsKey($acc.dir)) { continue }
            $u = Parse-Usage (Wait-Claude $usageJobs[$acc.dir] $deadline)
            foreach ($k in $u.Keys) { $acc[$k] = $u[$k] }
            $acc.checked_at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
            if ($acc.Contains('session_pct')) {
                $cache[$acc.dir] = [ordered]@{ session_pct = $acc.session_pct; session_reset = $acc.session_reset;
                                               week_pct = $acc.week_pct; week_reset = $acc.week_reset; checked_at = $acc.checked_at }
            }
        }
        Save-Json $script:CacheFile $cache
    } else {
        foreach ($acc in $accounts) {
            if ($acc.loggedIn -and $cache.ContainsKey($acc.dir)) {
                foreach ($p in $cache[$acc.dir].PSObject.Properties) { if (-not $acc.Contains($p.Name)) { $acc[$p.Name] = $p.Value } }
            }
        }
    }
    $known = @($accounts | Where-Object { $_.active }).Count -gt 0
    return [ordered]@{ ok = $true; active_dir = $active; active_known = $known; accounts = $accounts;
                       hermes = [bool](Find-Hermes); settings = (Load-Settings) }
}

# ============================================================ actions

function Ps-Exe {
    $p = (Get-Process -Id $PID).Path
    if ($p -and ($p -like '*powershell*.exe' -or $p -like '*pwsh*.exe')) { return $p }
    return (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe')
}

function Open-Login([string]$dir) {
    $exe = Find-Claude
    $s = 'Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue; '
    if (Same-Path $dir $script:DefaultDir) {
        $s += 'Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue; '
    } else {
        $s += "`$env:CLAUDE_CONFIG_DIR = '" + $dir.Replace("'", "''") + "'; "
    }
    $s += "`$host.UI.RawUI.WindowTitle = 'Claude Switcher - dang nhap " + (Name-For $dir).Replace("'", "''") + "'; "
    $s += "Write-Host 'Đăng nhập tài khoản Claude cho: " + (Name-For $dir).Replace("'", "''") + "' -ForegroundColor Cyan; "
    $s += "& '" + $exe.Replace("'", "''") + "' auth login; "
    $s += "Write-Host ''; Write-Host 'Xong. Đóng cửa sổ này, mở lại Claude Switcher và bấm Làm mới.' -ForegroundColor Green"
    $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($s))
    Start-Process -FilePath (Ps-Exe) -ArgumentList "-NoProfile -NoExit -ExecutionPolicy Bypass -EncodedCommand $enc" | Out-Null
}

function Cmd-Switch([string]$name) {
    $dir = Dir-For $name
    if (-not (Test-Path -LiteralPath $dir)) { return @{ ok = $false; error = "Chưa có thư mục $dir. Thêm tài khoản trước." } }
    $deadline = (Get-Date).AddSeconds(30)
    $auth = Auth-Info (Wait-Claude (Start-Claude $dir @('auth', 'status') $null $null) $deadline)
    if (-not $auth.loggedIn) { return @{ ok = $false; error = "Tài khoản '$name' chưa đăng nhập. Đăng nhập lại trước." } }
    $hermes = Set-Active $dir
    return [ordered]@{ ok = $true; active = $name; email = $auth.email; hermes = $hermes; hint = (Switch-Hint $hermes) }
}

function Cmd-Add([string]$name) {
    if ($name -eq 'default') { return @{ ok = $false; error = "'default' đã có sẵn." } }
    $dir = Dir-For $name
    $isNew = -not (Test-Path -LiteralPath $dir)
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    if ($isNew) {
        # Carry over personal Claude Code settings so the new login behaves the same.
        foreach ($f in @('settings.json', 'CLAUDE.md')) {
            $src = Join-Path $script:DefaultDir $f
            if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $dir $f) -Force }
        }
    }
    Open-Login $dir
    return [ordered]@{ ok = $true; dir = $dir }
}

function Cmd-Relogin([string]$name) {
    $dir = Dir-For $name
    if (-not (Test-Path -LiteralPath $dir)) { return @{ ok = $false; error = "Chưa có thư mục $dir." } }
    Open-Login $dir
    return [ordered]@{ ok = $true; dir = $dir }
}

function Cmd-Remove([string]$name) {
    if ($name -eq 'default') { return @{ ok = $false; error = 'Không xóa tài khoản default.' } }
    $dir = Dir-For $name
    if (-not (Test-Path -LiteralPath $dir)) { return @{ ok = $false; error = "Chưa có thư mục $dir." } }
    if (Same-Path (Active-Dir) $dir) { return @{ ok = $false; error = 'Tài khoản này đang được dùng. Chuyển sang tài khoản khác trước.' } }
    [void](Wait-Claude (Start-Claude $dir @('auth', 'logout') $null $null) ((Get-Date).AddSeconds(30)))
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($dir, 'OnlyErrorDialogs', 'SendToRecycleBin')
    $s = Load-Settings
    if ($s.primary -eq $name) { $s.primary = ''; Save-Json $script:SettingsFile $s }
    return [ordered]@{ ok = $true; recycled = $dir }
}

function Worst($acc) {
    $a = 0.0; $b = 0.0
    if ($null -ne $acc.session_pct) { $a = [double]$acc.session_pct }
    if ($null -ne $acc.week_pct) { $b = [double]$acc.week_pct }
    return [math]::Max($a, $b)
}

function Label-Of($acc) { if ($acc.email) { return [string]$acc.email } else { return [string]$acc.name } }

function Cmd-Auto {
    $settings = Load-Settings
    $data = List-Accounts $true
    $auto = [ordered]@{ switched = $false; reason = ''; message = '' }
    $data.auto = $auto
    $th = [double]$settings.threshold
    $current = @($data.accounts | Where-Object { $_.active }) | Select-Object -First 1
    if (-not $settings.auto_switch) {
        $auto.reason = 'auto_switch is off'
        return $data
    }
    if ($current -and $current.loggedIn -and $current.Contains('session_pct') -and (Worst $current) -lt $th) {
        $auto.reason = 'active account at {0:N0}%' -f (Worst $current)
        return $data
    }
    $cands = @($data.accounts | Where-Object { -not $_.active -and $_.loggedIn -and $_.Contains('session_pct') -and (Worst $_) -lt $th })
    if ($cands.Count -eq 0) {
        $auto.reason = 'no account below the threshold'
        if ($current) { $auto.message = (Label-Of $current) + ' sắp hết hạn mức. Không còn tài khoản nào dư.' }
        return $data
    }
    $best = $cands | Sort-Object @{ Expression = { [double]$_.session_pct } }, @{ Expression = { [double]$_.week_pct } } | Select-Object -First 1
    $hermes = Set-Active $best.dir
    foreach ($a in $data.accounts) { $a.active = ($a.dir -eq $best.dir) }
    $data.active_dir = $best.dir
    $auto.switched = $true
    $auto.to = $best.name
    $auto.message = 'Sắp hết hạn mức. Đã chuyển sang ' + (Label-Of $best) + '. ' + (Switch-Hint $hermes)
    return $data
}

function Cmd-Settings([string]$key, [string]$val) {
    $s = Load-Settings
    if ($key) {
        switch ($key) {
            'auto_switch' { $s.auto_switch = @('1', 'true', 'on', 'yes') -contains $val.ToLowerInvariant() }
            'threshold' { $s.threshold = [math]::Max(50, [math]::Min(100, [int]$val)) }
            'primary' {
                if ($val -eq '*') { $val = '' }
                if ($val -and -not (Test-Path -LiteralPath (Dir-For $val))) { return @{ ok = $false; error = "Không có tài khoản '$val'." } }
                $s.primary = $val
            }
            default { return @{ ok = $false; error = "Không có setting $key" } }
        }
        Save-Json $script:SettingsFile $s
    }
    return [ordered]@{ ok = $true; settings = $s }
}

function Invoke-Cli {
    $result = $null
    try {
        switch ($Cmd) {
            'list' { $result = List-Accounts ([bool]$Usage) }
            'switch' { $result = Cmd-Switch $Name }
            'add' { $result = Cmd-Add $Name }
            'relogin' { $result = Cmd-Relogin $Name }
            'remove' { $result = Cmd-Remove $Name }
            'auto' { $result = Cmd-Auto }
            'settings' { $result = Cmd-Settings $Name $Value }
            'probe' {
                $job = Start-UsageProbe (Dir-For $Name)
                $out = Wait-Claude $job ((Get-Date).AddSeconds(35))
                $err = $null; if ($job.Err.IsCompleted) { $err = $job.Err.Result }
                $result = [ordered]@{ ok = $true; parsed = (Parse-Usage $out); stdout = $out; stderr = $err }
            }
            default { $result = @{ ok = $false; error = "Lệnh không hợp lệ: $Cmd" } }
        }
    } catch {
        $result = @{ ok = $false; error = $_.Exception.Message }
    }
    $json = $result | ConvertTo-Json -Depth 8
    $bytes = $script:Utf8.GetBytes($json + "`n")
    $out = [Console]::OpenStandardOutput()
    $out.Write($bytes, 0, $bytes.Length)
    $out.Flush()
    if ($result.ok) { return 0 } else { return 1 }
}

# ============================================================ drawing

function Load-Gui {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing, Microsoft.VisualBasic
    if (-not ('CS.Native' -as [type])) {
        Add-Type -Namespace CS -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool DestroyIcon(System.IntPtr h);
[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(System.IntPtr hwnd, int attr, ref int val, int size);
'@
    }
}

function Rgb([int]$r, [int]$g, [int]$b) { return [Drawing.Color]::FromArgb($r, $g, $b) }

function Read-Personalize([string]$key) {
    try { return [int](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction Stop).$key } catch { return 1 }
}

function Set-Palette {
    $dark = (Read-Personalize 'AppsUseLightTheme') -eq 0
    if ($Theme -eq 'dark') { $dark = $true } elseif ($Theme -eq 'light') { $dark = $false }
    if ($dark) {
        $script:P = @{ Bg = (Rgb 32 32 32); Border = (Rgb 70 70 70); Fg = (Rgb 243 243 243); Muted = (Rgb 160 160 160)
                       Track = (Rgb 64 64 64); Btn = (Rgb 52 52 52); BtnBorder = (Rgb 84 84 84); Sep = (Rgb 52 52 52) }
    } else {
        $script:P = @{ Bg = (Rgb 249 249 249); Border = (Rgb 210 210 210); Fg = (Rgb 26 26 26); Muted = (Rgb 110 110 110)
                       Track = (Rgb 226 226 226); Btn = (Rgb 255 255 255); BtnBorder = (Rgb 200 200 200); Sep = (Rgb 228 228 228) }
    }
    $script:P.Accent = Rgb 217 119 87
    $script:P.Alert = Rgb 229 72 77
    $script:P.Good = Rgb 46 160 67
    $script:TaskbarLight = (Read-Personalize 'SystemUsesLightTheme') -eq 1
}

function S([double]$n) { return [int][math]::Round($n * $script:Scale) }

function Fill-Round($g, $brush, [single]$x, [single]$y, [single]$w, [single]$h) {
    $path = New-Object Drawing.Drawing2D.GraphicsPath
    $path.AddArc($x, $y, $h, $h, 90, 180)
    $path.AddArc($x + $w - $h, $y, $h, $h, 270, 180)
    $path.CloseFigure()
    $g.FillPath($brush, $path)
    $path.Dispose()
}

function Draw-Ring($g, [single]$c, [single]$r, [single]$width, [double]$fraction, [Drawing.Color]$color) {
    $f = [math]::Max(0.0, [math]::Min(1.0, $fraction))
    if ($f -le 0.005) { return }
    $pen = New-Object Drawing.Pen($color, $width)
    if ($f -ge 0.999) {
        $g.DrawEllipse($pen, $c - $r, $c - $r, 2 * $r, 2 * $r)
    } else {
        $pen.StartCap = [Drawing.Drawing2D.LineCap]::Round
        $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
        $g.DrawArc($pen, $c - $r, $c - $r, 2 * $r, 2 * $r, [single]-90, [single](360 * $f))
    }
    $pen.Dispose()
}

function Pct($v) { if ($null -eq $v -or $v -eq '') { return $null }; return [double]$v }

# Outer ring = 5-hour window, inner ring = weekly window (same as the Mac version).
function New-RingBitmap([int]$sz, $session, $week, [Drawing.Color]$ink, $background) {
    $bmp = New-Object Drawing.Bitmap($sz, $sz, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([Drawing.Color]::Transparent)
    $k = $sz / 18.0
    if ($background) {
        $b = New-Object Drawing.SolidBrush($background)
        Fill-Round $g $b 0 0 $sz $sz
        $b.Dispose()
        $k = $sz / 24.0
        $g.TranslateTransform([single](3 * $k), [single](3 * $k))
    }
    $c = [single](9 * $k)
    $faint = [Drawing.Color]::FromArgb(80, $ink)
    Draw-Ring $g $c ([single](7.2 * $k)) ([single](2.2 * $k)) 1 $faint
    $s = Pct $session; if ($null -ne $s) { Draw-Ring $g $c ([single](7.2 * $k)) ([single](2.2 * $k)) ($s / 100) $ink }
    Draw-Ring $g $c ([single](3.6 * $k)) ([single](2.0 * $k)) 1 $faint
    $w = Pct $week; if ($null -ne $w) { Draw-Ring $g $c ([single](3.6 * $k)) ([single](2.0 * $k)) ($w / 100) $ink }
    $g.Dispose()
    return $bmp
}

function Save-Ico([string]$path) {
    $bmp = New-RingBitmap 256 70 40 ([Drawing.Color]::White) (Rgb 217 119 87)
    $ms = New-Object IO.MemoryStream
    $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png)
    $png = $ms.ToArray()
    $fs = [IO.File]::Create($path)
    $bw = New-Object IO.BinaryWriter($fs)
    $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
    $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
    $bw.Write($png)
    $bw.Close()
    $bmp.Dispose()
}

function Alert-Level {
    if ($script:Snap -and $script:Snap.settings -and $script:Snap.settings.auto_switch) { return [double]$script:Snap.settings.threshold }
    return 90.0
}

function New-Bar([int]$w, [int]$h, $pct, [bool]$dim) {
    $bmp = New-Object Drawing.Bitmap($w, $h)
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear($script:P.Bg)
    $bh = [math]::Max(4, (S 6)); $top = [int](($h - $bh) / 2)
    $track = New-Object Drawing.SolidBrush($script:P.Track)
    Fill-Round $g $track 0 $top $w $bh
    $track.Dispose()
    $v = Pct $pct
    if ($null -ne $v -and -not $dim) {
        $f = [math]::Max(0.0, [math]::Min(1.0, $v / 100))
        if ($f -gt 0.005) {
            $color = $script:P.Accent
            if ($v -ge (Alert-Level)) { $color = $script:P.Alert }
            $fill = New-Object Drawing.SolidBrush($color)
            Fill-Round $g $fill 0 $top ([math]::Max($bh, $w * $f)) $bh
            $fill.Dispose()
        }
    }
    $g.Dispose()
    return $bmp
}

function To-Date($v) {
    if ($null -eq $v -or $v -eq '') { return $null }
    if ($v -is [datetime]) { return $v.ToLocalTime() }
    try {
        $n = 0.0
        if ([double]::TryParse([string]$v, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$n)) {
            if ($n -gt 1e12) { $n = $n / 1000 }
            return [DateTimeOffset]::FromUnixTimeSeconds([long]$n).LocalDateTime
        }
        return [DateTimeOffset]::Parse([string]$v, [Globalization.CultureInfo]::InvariantCulture).LocalDateTime
    } catch { return $null }
}

function Format-Reset($v) {
    $d = To-Date $v
    if (-not $d) { return '' }
    $span = $d - (Get-Date)
    if ($span.TotalMinutes -le 0) { return 'vừa reset' }
    if ($span.TotalHours -lt 1) { return ('còn {0} phút' -f [int][math]::Ceiling($span.TotalMinutes)) }
    if ($span.TotalHours -lt 24) { return ('còn {0}g{1:00}' -f [int][math]::Floor($span.TotalHours), $span.Minutes) }
    $days = @('CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7')
    return ($days[[int]$d.DayOfWeek] + ' ' + $d.ToString('HH:mm'))
}

# ============================================================ tray app

function New-Label([string]$text, [int]$x, [int]$y, [int]$w, [int]$h, $color, $font, [string]$align) {
    $l = New-Object Windows.Forms.Label
    $l.Text = $text
    $l.Location = New-Object Drawing.Point($x, $y)
    $l.Size = New-Object Drawing.Size($w, $h)
    $l.ForeColor = $color
    $l.BackColor = $script:P.Bg
    $l.Font = $font
    $l.AutoEllipsis = $true
    $l.UseMnemonic = $false
    if ($align) { $l.TextAlign = [Drawing.ContentAlignment]$align } else { $l.TextAlign = [Drawing.ContentAlignment]::MiddleLeft }
    $script:Form.Controls.Add($l)
    return $l
}

function New-Button([string]$text, [int]$x, [int]$y, [int]$w, [int]$h, $tag, [scriptblock]$onClick, [bool]$flat) {
    $b = New-Object Windows.Forms.Button
    $b.Text = $text
    $b.Location = New-Object Drawing.Point($x, $y)
    $b.Size = New-Object Drawing.Size($w, $h)
    $b.FlatStyle = [Windows.Forms.FlatStyle]::Flat
    $b.UseVisualStyleBackColor = $false
    $b.UseMnemonic = $false
    $b.Font = $script:F.Body
    $b.Tag = $tag
    $b.Cursor = [Windows.Forms.Cursors]::Hand
    $b.TabStop = $false
    if ($flat) {
        $b.BackColor = $script:P.Bg
        $b.ForeColor = $script:P.Fg
        $b.FlatAppearance.BorderSize = 0
        $b.FlatAppearance.MouseOverBackColor = $script:P.Btn
    } else {
        $b.BackColor = $script:P.Btn
        $b.ForeColor = $script:P.Fg
        $b.FlatAppearance.BorderColor = $script:P.BtnBorder
    }
    $b.Enabled = -not $script:Busy
    $b.Add_Click($onClick)
    $script:Form.Controls.Add($b)
    return $b
}

function Add-Sep([int]$y, [int]$pad, [int]$inner) {
    $l = New-Object Windows.Forms.Label
    $l.Location = New-Object Drawing.Point($pad, $y)
    $l.Size = New-Object Drawing.Size($inner, 1)
    $l.BackColor = $script:P.Sep
    $script:Form.Controls.Add($l)
}

function Add-UsageRow([string]$label, $pct, $reset, [int]$y, [int]$pad, [int]$inner, [bool]$dim) {
    $rowH = S 20
    $labelW = S 44; $pctW = S 40; $resetW = S 76
    $barW = $inner - $labelW - $pctW - $resetW - (S 8)
    [void](New-Label $label $pad $y $labelW $rowH $script:P.Muted $script:F.Small $null)
    $pb = New-Object Windows.Forms.PictureBox
    $pb.Location = New-Object Drawing.Point(($pad + $labelW), $y)
    $pb.Size = New-Object Drawing.Size($barW, $rowH)
    $pb.Image = New-Bar $barW $rowH $pct $dim
    $script:Form.Controls.Add($pb)
    $v = Pct $pct
    $text = '-'
    if ($null -ne $v -and -not $dim) { $text = ('{0:N0}%' -f $v) }
    $color = $script:P.Fg
    if ($null -ne $v -and $v -ge (Alert-Level)) { $color = $script:P.Alert }
    [void](New-Label $text ($pad + $labelW + $barW) $y $pctW $rowH $color $script:F.Body 'MiddleRight')
    $r = ''
    if (-not $dim) { $r = Format-Reset $reset }
    $rl = New-Label $r ($pad + $inner - $resetW) $y $resetW $rowH $script:P.Muted $script:F.Small 'MiddleRight'
    $d = To-Date $reset
    if ($d) { $script:Tips.SetToolTip($rl, 'Reset lúc ' + $d.ToString('ddd dd/MM HH:mm')) }
}

function Add-Card($acc, [int]$y, [int]$pad, [int]$inner) {
    $btnW = S 92; $moreW = S 28; $h = S 26
    $title = Label-Of $acc
    $titleColor = $script:P.Fg
    if (-not $acc.loggedIn) { $titleColor = $script:P.Muted }
    $tl = New-Label $title $pad $y ($inner - $btnW - $moreW - (S 8)) (S 22) $titleColor $script:F.Title $null
    $script:Tips.SetToolTip($tl, [string]$acc.dir)
    $parts = New-Object Collections.Generic.List[string]
    $parts.Add([string]$acc.name)
    if (-not $acc.loggedIn) { $parts.Add('chưa đăng nhập') }
    if ($acc.orgName) { $parts.Add([string]$acc.orgName) }
    if ($acc.subscriptionType) { $parts.Add([string]$acc.subscriptionType) }
    if ($script:Snap.settings.primary -and $script:Snap.settings.primary -eq $acc.name) { $parts.Add('ưu tiên') }
    [void](New-Label ($parts -join ' · ') $pad ($y + (S 21)) ($inner - $btnW - $moreW - (S 8)) (S 18) $script:P.Muted $script:F.Small $null)

    $bx = $pad + $inner - $moreW - (S 4) - $btnW
    if ($acc.active) {
        $al = New-Label '● Đang dùng' $bx $y $btnW $h $script:P.Accent $script:F.Body 'MiddleRight'
        $script:Tips.SetToolTip($al, 'Terminal / VS Code mở mới sẽ dùng tài khoản này')
    } elseif (-not $acc.loggedIn) {
        [void](New-Button 'Đăng nhập' $bx $y $btnW $h $acc.name { Do-Relogin ([string]$this.Tag) } $false)
    } else {
        [void](New-Button 'Dùng' $bx $y $btnW $h $acc.name { Do-Switch ([string]$this.Tag) } $false)
    }
    $more = New-Button '⋯' ($pad + $inner - $moreW) $y $moreW $h $acc.name { Show-AccountMenu $this } $true
    $more.Enabled = $true
    $script:Tips.SetToolTip($more, 'Quản lý tài khoản')
    $y += S 46
    $dim = -not $acc.loggedIn
    Add-UsageRow '5 giờ' $acc.session_pct $acc.session_reset $y $pad $inner $dim
    $y += S 22
    Add-UsageRow 'Tuần' $acc.week_pct $acc.week_reset $y $pad $inner $dim
    $y += S 22
    if ($acc.error -and $acc.loggedIn) {
        [void](New-Label ([string]$acc.error) $pad $y $inner (S 18) $script:P.Alert $script:F.Small $null)
        $y += S 18
    }
    return $y
}

function Build-Panel {
    $f = $script:Form
    $script:Building = $true
    $f.SuspendLayout()
    $old = @($f.Controls | ForEach-Object { $_ })
    $f.Controls.Clear()
    foreach ($c in $old) {
        if ($c -is [Windows.Forms.PictureBox] -and $c.Image) { $c.Image.Dispose() }
        $c.Dispose()
    }
    $script:Tips.RemoveAll()
    $W = S 352; $pad = S 16; $inner = $W - 2 * $pad
    $y = S 14

    [void](New-Label 'Claude Switcher' $pad $y ($inner - (S 120)) (S 20) $script:P.Fg $script:F.Head $null)
    $status = ''
    if ($script:Busy) { $status = 'Đang kiểm tra…' }
    elseif ($script:LastRefresh -gt [datetime]::MinValue) { $status = 'Cập nhật ' + $script:LastRefresh.ToString('HH:mm') }
    [void](New-Label $status ($pad + $inner - (S 110)) $y (S 110) (S 20) $script:P.Muted $script:F.Small 'MiddleRight')
    $y += S 30

    if ($script:LastError) {
        $el = New-Label ([string]$script:LastError) $pad $y $inner (S 34) $script:P.Alert $script:F.Small 'TopLeft'
        $el.AutoEllipsis = $true
        $script:Tips.SetToolTip($el, [string]$script:LastError)
        $y += S 40
    }

    $accounts = @()
    if ($script:Snap) { $accounts = @($script:Snap.accounts) }
    if ($accounts.Count -eq 0) {
        $t = 'Chưa có tài khoản'
        if ($script:Busy) { $t = 'Đang tải…' }
        [void](New-Label $t $pad $y $inner (S 24) $script:P.Muted $script:F.Body $null)
        $y += S 30
    }
    $i = 0
    foreach ($acc in $accounts) {
        if ($i -gt 0) { Add-Sep ($y + (S 6)) $pad $inner; $y += S 16 }
        $y = Add-Card $acc $y $pad $inner
        $i++
    }

    $y += S 6
    Add-Sep $y $pad $inner
    $y += S 10
    $cb = New-Object Windows.Forms.CheckBox
    $cb.Text = 'Tự đổi tài khoản khi đạt'
    $cb.Location = New-Object Drawing.Point($pad, $y)
    $cb.Size = New-Object Drawing.Size(($inner - (S 76)), (S 24))
    $cb.ForeColor = $script:P.Fg
    $cb.BackColor = $script:P.Bg
    $cb.Font = $script:F.Body
    $cb.TabStop = $false
    $cb.Checked = [bool]($script:Snap -and $script:Snap.settings.auto_switch)
    $cb.Enabled = -not $script:Busy
    $cb.Add_CheckedChanged({ if (-not $script:Building) { Do-SetAuto $this.Checked } })
    $script:Form.Controls.Add($cb)
    $script:Tips.SetToolTip($cb, 'Khi tài khoản đang dùng chạm mức này, chuyển sang tài khoản còn dư nhiều nhất (kiểm tra mỗi 5 phút).')
    $combo = New-Object Windows.Forms.ComboBox
    $combo.DropDownStyle = [Windows.Forms.ComboBoxStyle]::DropDownList
    $combo.FlatStyle = [Windows.Forms.FlatStyle]::Flat
    $combo.BackColor = $script:P.Btn
    $combo.ForeColor = $script:P.Fg
    $combo.Font = $script:F.Body
    $combo.Location = New-Object Drawing.Point(($pad + $inner - (S 72)), $y)
    $combo.Size = New-Object Drawing.Size((S 72), (S 24))
    $combo.TabStop = $false
    foreach ($t in $script:Thresholds) { [void]$combo.Items.Add("$t%") }
    $cur = 95
    if ($script:Snap) { $cur = [int]$script:Snap.settings.threshold }
    $idx = [array]::IndexOf($script:Thresholds, $cur)
    if ($idx -lt 0) { $idx = 5 }
    $combo.SelectedIndex = $idx
    $combo.Enabled = (-not $script:Busy) -and $cb.Checked
    $combo.Add_SelectedIndexChanged({ if (-not $script:Building) { Do-SetThreshold $script:Thresholds[$this.SelectedIndex] } })
    $script:Form.Controls.Add($combo)
    $y += S 30

    $note = 'Áp dụng cho terminal / VS Code mở sau khi đổi.'
    if ($script:Snap -and $script:Snap.hermes) { $note = 'Hermes đổi ngay. Terminal / VS Code: mở mới sau khi đổi.' }
    [void](New-Label $note $pad $y $inner (S 18) $script:P.Muted $script:F.Small $null)
    $y += S 26

    $bh = S 28
    [void](New-Button '+ Thêm tài khoản' $pad $y (S 128) $bh $null { Do-Add } $true)
    $quit = New-Button 'Thoát' ($pad + $inner - (S 56)) $y (S 56) $bh $null { Exit-App } $true
    $quit.Enabled = $true
    [void](New-Button 'Làm mới' ($pad + $inner - (S 56) - (S 76)) $y (S 76) $bh $null { Start-Refresh $true $true } $true)
    $y += $bh + (S 12)

    $f.ClientSize = New-Object Drawing.Size($W, $y)
    $f.ResumeLayout()
    $script:Building = $false
    if (-not $Snapshot) { Position-Panel }
}

function Position-Panel {
    $f = $script:Form
    $scr = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position)
    $wa = $scr.WorkingArea; $b = $scr.Bounds; $m = S 12
    $x = $wa.Right - $f.Width - $m
    $y = $wa.Bottom - $f.Height - $m
    if ($wa.Top -gt $b.Top) { $y = $wa.Top + $m }
    if ($wa.Left -gt $b.Left) { $x = $wa.Left + $m }
    $f.Location = New-Object Drawing.Point($x, $y)
}

function Request-Rebuild { $script:NeedRebuild = $true }

function Set-Busy([bool]$v) {
    $script:Busy = $v
    Request-Rebuild
}

function Start-Backend([string[]]$cliArgs, [scriptblock]$onDone, $ctx) {
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = Ps-Exe
    $psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -File ' + (Quote-Arg $script:SelfPath) + ' ' + ((@($cliArgs) | ForEach-Object { Quote-Arg $_ }) -join ' ')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    $p = [Diagnostics.Process]::Start($psi)
    $script:Jobs.Add(@{ Proc = $p; Out = $p.StandardOutput.ReadToEndAsync(); Err = $p.StandardError.ReadToEndAsync();
                        OnDone = $onDone; Ctx = $ctx; Started = (Get-Date) })
}

function Poll-Jobs {
    for ($i = $script:Jobs.Count - 1; $i -ge 0; $i--) {
        $j = $script:Jobs[$i]
        if (-not $j.Proc.HasExited) {
            if (((Get-Date) - $j.Started).TotalSeconds -gt 150) { Stop-Tree $j.Proc.Id }
            continue
        }
        $script:Jobs.RemoveAt($i)
        [void]$j.Out.Wait(3000); [void]$j.Err.Wait(1000)
        $out = $j.Out.Result; $errText = $j.Err.Result
        $json = Parse-JsonObject $out
        $err = $null
        if (-not $json) {
            $first = (([string]$errText) + ' ' + ([string]$out)).Trim()
            if ($first.Length -gt 300) { $first = $first.Substring(0, 300) }
            $err = 'Lỗi backend: ' + $first
            Write-Log ("backend failed: " + $errText + $out)
        } elseif (-not $json.ok) {
            $err = [string]$json.error
        }
        & $j.OnDone $json $err $j.Ctx
    }
}

function On-ListDone($json, $err, $ctx) {
    $script:Busy = $false
    if ($json -and $json.accounts) {
        $script:Snap = $json
        if ($ctx -eq 'usage') { $script:LastRefresh = Get-Date }
    }
    $script:LastError = $err
    if ($json -and $json.auto -and $json.auto.message) {
        $msg = [string]$json.auto.message
        $stale = ((Get-Date) - $script:LastAlertAt).TotalMinutes -gt 60
        if ($json.auto.switched -or $msg -ne $script:LastAlert -or $stale) {
            Show-Toast $msg
            $script:LastAlert = $msg; $script:LastAlertAt = Get-Date
        }
    }
    Update-TrayIcon
    Request-Rebuild
}

function Start-Refresh([bool]$withUsage, [bool]$auto) {
    if ($script:Busy) { return }
    Set-Busy $true
    if ($auto) { $cli = @('-Cmd', 'auto'); $ctx = 'usage' }
    elseif ($withUsage) { $cli = @('-Cmd', 'list', '-Usage'); $ctx = 'usage' }
    else { $cli = @('-Cmd', 'list'); $ctx = 'quick' }
    Start-Backend $cli { param($json, $err, $ctx) On-ListDone $json $err $ctx } $ctx
}

function Run-Action([string[]]$cli, [string]$okMessage, [bool]$withUsage) {
    if ($script:Busy) { return }
    Set-Busy $true
    Start-Backend $cli {
        param($json, $err, $ctx)
        $script:Busy = $false
        if ($err) {
            $script:LastError = $err
            [void][Windows.Forms.MessageBox]::Show($err, 'Claude Switcher', 'OK', 'Warning')
        } elseif ($ctx.Message) {
            $m = $ctx.Message
            if ($json.email) { $m = $m.Replace('{email}', [string]$json.email) } else { $m = $m.Replace('{email}', [string]$json.active) }
            if ($json.hint) { $m += ' ' + [string]$json.hint }
            Show-Toast $m
        }
        Start-Refresh $ctx.Usage $false
    } @{ Message = $okMessage; Usage = $withUsage }
}

function Show-Toast([string]$text) {
    try { $script:Tray.ShowBalloonTip(5000, 'Claude Switcher', $text, [Windows.Forms.ToolTipIcon]::Info) } catch {}
}

function Do-Switch([string]$name) {
    Run-Action @('-Cmd', 'switch', '-Name', $name) 'Đã chuyển sang {email}.' $false
}

function Do-Relogin([string]$name) {
    Hide-Panel
    Run-Action @('-Cmd', 'relogin', '-Name', $name) '' $false
}

function Do-Add {
    Hide-Panel
    $text = "Đặt một tên ngắn cho tài khoản mới (chữ thường a-z, số, - hoặc _), ví dụ: work, canhan.`r`n`r`n" +
            "Một cửa sổ PowerShell sẽ mở để đăng nhập Claude. Đăng nhập xong thì mở lại Claude Switcher."
    $n = [Microsoft.VisualBasic.Interaction]::InputBox($text, 'Thêm tài khoản Claude', '')
    if ($null -eq $n) { return }
    $n = $n.Trim().ToLowerInvariant()
    if (-not $n) { return }
    if ($n -cnotmatch $script:NameRe -or $n -eq 'default') {
        [void][Windows.Forms.MessageBox]::Show("Tên '$n' không hợp lệ. Chỉ dùng a-z, 0-9, - hoặc _.", 'Claude Switcher', 'OK', 'Warning')
        return
    }
    Run-Action @('-Cmd', 'add', '-Name', $n) '' $false
}

function Do-Remove([string]$name) {
    Hide-Panel
    $dir = Dir-For $name
    $r = [Windows.Forms.MessageBox]::Show("Xóa tài khoản '$name'?`r`n`r`nTài khoản sẽ bị đăng xuất và thư mục $dir được chuyển vào Thùng rác.",
                                          'Claude Switcher', 'OKCancel', 'Warning')
    if ($r -ne [Windows.Forms.DialogResult]::OK) { return }
    Run-Action @('-Cmd', 'remove', '-Name', $name) "Đã xóa '$name'." $false
}

function Do-Primary([string]$name) {
    $v = $name
    if ($script:Snap -and $script:Snap.settings.primary -eq $name) { $v = '*' }
    Run-Action @('-Cmd', 'settings', '-Name', 'primary', '-Value', $v) '' $false
}

function Do-SetAuto([bool]$on) {
    $val = 'off'; if ($on) { $val = 'on' }
    if ($script:Busy) { Request-Rebuild; return }
    Set-Busy $true
    Start-Backend @('-Cmd', 'settings', '-Name', 'auto_switch', '-Value', $val) {
        param($json, $err, $ctx)
        $script:Busy = $false
        if ($err) { $script:LastError = $err }
        Start-Refresh $true $ctx
    } $on
}

function Do-SetThreshold([int]$v) {
    Run-Action @('-Cmd', 'settings', '-Name', 'threshold', '-Value', [string]$v) '' $false
}

function Show-AccountMenu($button) {
    $name = [string]$button.Tag
    $acc = $null
    foreach ($a in @($script:Snap.accounts)) { if ($a.name -eq $name) { $acc = $a } }
    $m = New-Object Windows.Forms.ContextMenuStrip
    $m.Font = $script:F.Body
    $it = $m.Items.Add('Ưu tiên lên đầu danh sách')
    $it.Checked = ($script:Snap.settings.primary -eq $name)
    $it.Tag = $name
    $it.Add_Click({ Do-Primary ([string]$this.Tag) })
    $it = $m.Items.Add('Đăng nhập lại')
    $it.Tag = $name
    $it.Add_Click({ Do-Relogin ([string]$this.Tag) })
    $it = $m.Items.Add('Mở thư mục')
    $it.Tag = [string]$acc.dir
    $it.Add_Click({ Start-Process explorer.exe -ArgumentList (Quote-Arg ([string]$this.Tag)) })
    if ($name -ne 'default') {
        [void]$m.Items.Add('-')
        $it = $m.Items.Add('Xóa tài khoản…')
        $it.Tag = $name
        $it.Enabled = -not ($acc -and $acc.active) -and -not $script:Busy
        $it.Add_Click({ Do-Remove ([string]$this.Tag) })
    }
    $m.Show($button, (New-Object Drawing.Point(0, $button.Height)))
}

function Startup-Link { return (Join-Path ([Environment]::GetFolderPath('Startup')) 'Claude Switcher.lnk') }
function Menu-Link { return (Join-Path ([Environment]::GetFolderPath('Programs')) 'Claude Switcher.lnk') }

function New-Shortcut([string]$path) {
    $vbs = Join-Path $script:InstallDir 'ClaudeSwitcher.vbs'
    $sh = New-Object -ComObject WScript.Shell
    $lnk = $sh.CreateShortcut($path)
    $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $lnk.Arguments = '"' + $vbs + '"'
    $lnk.WorkingDirectory = $script:InstallDir
    $ico = Join-Path $script:InstallDir 'ClaudeSwitcher.ico'
    if (Test-Path $ico) { $lnk.IconLocation = $ico + ',0' }
    $lnk.Description = 'Claude Switcher'
    $lnk.Save()
}

function Toggle-Startup {
    $p = Startup-Link
    if (Test-Path $p) { Remove-Item $p -Force } else { New-Shortcut $p }
}

function Do-Uninstall {
    Hide-Panel
    $r = [Windows.Forms.MessageBox]::Show("Gỡ Claude Switcher khỏi máy?`r`n`r`nCác tài khoản Claude (thư mục .claude-*) vẫn được giữ nguyên.",
                                          'Claude Switcher', 'OKCancel', 'Question')
    if ($r -ne [Windows.Forms.DialogResult]::OK) { return }
    foreach ($p in @((Startup-Link), (Menu-Link))) { if (Test-Path $p) { Remove-Item $p -Force } }
    $cmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
    Start-Process -FilePath $cmdExe -WindowStyle Hidden -ArgumentList ('/c timeout /t 2 /nobreak >nul & rmdir /s /q "' + $script:InstallDir + '"')
    Exit-App
}

function Hide-Panel {
    if ($script:Form.Visible) { $script:Form.Hide(); $script:HiddenAt = Get-Date }
}

function Show-Panel {
    Build-Panel
    $script:Form.Show()
    $script:Form.Activate()
    if (-not $script:Rounded) {
        try { $v = 2; [void][CS.Native]::DwmSetWindowAttribute($script:Form.Handle, 33, [ref]$v, 4) } catch {}
        $script:Rounded = $true
    }
    if (((Get-Date) - $script:LastRefresh).TotalSeconds -gt 60) { Start-Refresh $true $false }
}

function Toggle-Panel {
    if ($script:Form.Visible) { Hide-Panel; return }
    if (((Get-Date) - $script:HiddenAt).TotalMilliseconds -lt 400) { return }
    Show-Panel
}

function Update-TrayIcon {
    $a = $null
    if ($script:Snap) { $a = @($script:Snap.accounts | Where-Object { $_.active }) | Select-Object -First 1 }
    $alert = [bool]$script:LastError -or ($a -and -not $a.loggedIn) -or ($a -and (Worst $a) -ge (Alert-Level))
    $ink = Rgb 255 255 255
    if ($script:TaskbarLight) { $ink = Rgb 28 28 28 }
    if ($alert) { $ink = $script:P.Alert }
    $sz = [Windows.Forms.SystemInformation]::SmallIconSize.Width
    $s = $null; $w = $null
    if ($a) { $s = $a.session_pct; $w = $a.week_pct }
    $bmp = New-RingBitmap $sz $s $w $ink $null
    $h = $bmp.GetHicon()
    $bmp.Dispose()
    $old = $script:IconHandle
    $script:Tray.Icon = [Drawing.Icon]::FromHandle($h)
    $script:IconHandle = $h
    if ($old -and $old -ne [IntPtr]::Zero) { [void][CS.Native]::DestroyIcon($old) }
    $tip = 'Claude Switcher'
    if ($a) {
        $tip = 'Claude: ' + (Label-Of $a)
        if ($null -ne (Pct $a.session_pct)) { $tip += (' · 5h {0:N0}% · tuần {1:N0}%' -f (Pct $a.session_pct), (Pct $a.week_pct)) }
    }
    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
    $script:Tray.Text = $tip
}

function Exit-App {
    try { $script:Tray.Visible = $false; $script:Tray.Dispose() } catch {}
    [Windows.Forms.Application]::Exit()
}

function Init-Gui {
    Load-Gui
    [void][CS.Native]::SetProcessDPIAware()
    [Windows.Forms.Application]::EnableVisualStyles()
    $g = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
    $script:Scale = $g.DpiX / 96.0
    $g.Dispose()
    Set-Palette
    $script:F = @{
        Body  = New-Object Drawing.Font('Segoe UI', 9)
        Small = New-Object Drawing.Font('Segoe UI', 8.25)
        Title = New-Object Drawing.Font('Segoe UI Semibold', 9.75)
        Head  = New-Object Drawing.Font('Segoe UI Semibold', 10.5)
    }
    $script:Thresholds = [int[]]@(70, 75, 80, 85, 90, 95, 99)
    $script:Busy = $false
    $script:Building = $false
    $script:NeedRebuild = $false
    $script:LastError = $null
    $script:LastRefresh = [datetime]::MinValue
    $script:HiddenAt = [datetime]::MinValue
    $script:LastAlert = ''
    $script:LastAlertAt = [datetime]::MinValue
    $script:Jobs = New-Object Collections.Generic.List[object]
    $script:Tips = New-Object Windows.Forms.ToolTip

    $f = New-Object Windows.Forms.Form
    $f.FormBorderStyle = [Windows.Forms.FormBorderStyle]::None
    $f.ShowInTaskbar = $false
    $f.TopMost = $true
    $f.StartPosition = [Windows.Forms.FormStartPosition]::Manual
    $f.BackColor = $script:P.Bg
    $f.Font = $script:F.Body
    $f.Text = 'Claude Switcher'
    $f.KeyPreview = $true
    $f.Add_Paint({
        $pen = New-Object Drawing.Pen($script:P.Border)
        $_.Graphics.DrawRectangle($pen, 0, 0, $this.ClientSize.Width - 1, $this.ClientSize.Height - 1)
        $pen.Dispose()
    })
    $f.Add_KeyDown({ if ($_.KeyCode -eq 'Escape') { Hide-Panel } })
    $script:Form = $f
}

function Start-Tray {
    $created = $false
    $script:Mutex = New-Object Threading.Mutex($true, 'Local\ClaudeSwitcherTray', [ref]$created)
    if (-not $created) { return }
    Load-Gui
    [Windows.Forms.Application]::SetUnhandledExceptionMode([Windows.Forms.UnhandledExceptionMode]::CatchException)
    Init-Gui
    [Windows.Forms.Application]::add_ThreadException({
        param($sender, $e)
        Write-Log ('ui error: ' + $e.Exception.ToString())
        $script:LastError = $e.Exception.Message
        $script:Busy = $false
        Request-Rebuild
    })
    $script:Form.Add_Deactivate({ Hide-Panel })

    $tray = New-Object Windows.Forms.NotifyIcon
    $script:Tray = $tray
    $menu = New-Object Windows.Forms.ContextMenuStrip
    $menu.Font = $script:F.Body
    $menu.Items.Add('Mở Claude Switcher').Add_Click({ Show-Panel })
    $menu.Items.Add('Làm mới').Add_Click({ Start-Refresh $true $true })
    $menu.Items.Add('Thêm tài khoản…').Add_Click({ Do-Add })
    [void]$menu.Items.Add('-')
    $startup = $menu.Items.Add('Chạy cùng Windows')
    $startup.Add_Click({ try { Toggle-Startup } catch { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Claude Switcher') } })
    $uninstall = $menu.Items.Add('Gỡ cài đặt…')
    $uninstall.Add_Click({ Do-Uninstall })
    [void]$menu.Items.Add('-')
    $menu.Items.Add('Thoát').Add_Click({ Exit-App })
    $menu.Add_Opening({
        $inst = Same-Path (Split-Path $script:SelfPath -Parent) $script:InstallDir
        $this.Items[4].Enabled = $inst
        $this.Items[4].Checked = Test-Path (Startup-Link)
        $this.Items[5].Enabled = $inst
    })
    $tray.ContextMenuStrip = $menu
    $tray.Add_MouseClick({ if ($_.Button -eq [Windows.Forms.MouseButtons]::Left) { Toggle-Panel } })
    $tray.Add_BalloonTipClicked({ Show-Panel })
    Update-TrayIcon
    $tray.Visible = $true

    $poll = New-Object Windows.Forms.Timer
    $poll.Interval = 150
    $poll.Add_Tick({
        try {
            Poll-Jobs
            if ($script:NeedRebuild) {
                $script:NeedRebuild = $false
                if ($script:Form.Visible) { Build-Panel }
            }
        } catch { Write-Log ('poll error: ' + $_.Exception.ToString()); $script:Busy = $false }
    })
    $poll.Start()

    $timer = New-Object Windows.Forms.Timer
    $timer.Interval = 300000
    $timer.Add_Tick({ Start-Refresh $true $true })
    $timer.Start()

    Write-Log 'tray started'
    Start-Refresh $true $true
    [Windows.Forms.Application]::Run()
    try { $script:Mutex.ReleaseMutex() } catch {}
}

function Render-Snapshot([string]$path) {
    Init-Gui
    $soon = (Get-Date).ToUniversalTime().AddMinutes(133).ToString('o')
    $week = (Get-Date).ToUniversalTime().AddDays(2.4).ToString('o')
    $sample = @"
{"ok":true,"hermes":true,"settings":{"auto_switch":true,"threshold":90,"primary":"work"},"accounts":[
 {"name":"work","dir":"C:\\Users\\chi\\.claude-work","loggedIn":true,"email":"me@work.example","orgName":"Cong ty ABC","subscriptionType":"team","active":true,"session_pct":57,"session_reset":"$soon","week_pct":35,"week_reset":"$week"},
 {"name":"default","dir":"C:\\Users\\chi\\.claude","loggedIn":true,"email":"me@home.example","subscriptionType":"pro","active":false,"session_pct":93,"session_reset":"$soon","week_pct":61,"week_reset":"$week"},
 {"name":"phu","dir":"C:\\Users\\chi\\.claude-phu","loggedIn":false,"active":false}
]}
"@
    $script:Snap = $sample | ConvertFrom-Json
    $script:LastRefresh = Get-Date
    Build-Panel
    $f = $script:Form
    $f.Location = New-Object Drawing.Point(-4000, -4000)
    $f.Show()
    [Windows.Forms.Application]::DoEvents()
    $bmp = New-Object Drawing.Bitmap($f.Width, $f.Height)
    $f.DrawToBitmap($bmp, (New-Object Drawing.Rectangle(0, 0, $f.Width, $f.Height)))
    $bmp.Save($path, [Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    # Tray icons: normal + alert, on both taskbar colors, 4x zoom.
    $sheet = New-Object Drawing.Bitmap -ArgumentList 380, 90
    $g = [Drawing.Graphics]::FromImage($sheet)
    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.Clear((Rgb 128 128 128))
    $i = 0
    foreach ($case in @(@((Rgb 32 32 32), (Rgb 255 255 255), 57, 35), @((Rgb 32 32 32), $script:P.Alert, 93, 61),
                        @((Rgb 240 240 240), (Rgb 28 28 28), 57, 35), @((Rgb 240 240 240), $script:P.Alert, 93, 61))) {
        $bg = New-Object Drawing.SolidBrush($case[0])
        $g.FillRectangle($bg, 10 + $i * 82, 10, 72, 72)
        $ic = New-RingBitmap 16 $case[2] $case[3] $case[1] $null
        $g.DrawImage($ic, 14 + $i * 82, 14, 64, 64)
        $big = New-RingBitmap 64 $case[2] $case[3] $case[1] $null
        $big.Save(($path -replace '\.png$', "-ring$i.png"), [Drawing.Imaging.ImageFormat]::Png)
        $i++
    }
    $g.Dispose()
    $sheet.Save(($path -replace '\.png$', '-icons.png'), [Drawing.Imaging.ImageFormat]::Png)
    $ico = $path -replace '\.png$', '.ico'
    Save-Ico $ico
    $f.Close()
}

# ============================================================ install

function Do-Install {
    Load-Gui
    New-Item -ItemType Directory -Force -Path $script:InstallDir | Out-Null
    # Stop a running copy so the new version takes over.
    try {
        Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" |
            Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -like '*ClaudeSwitcher.ps1*' -and $_.CommandLine -notlike '*-Cmd*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch {}
    Start-Sleep -Milliseconds 500
    $target = Join-Path $script:InstallDir 'ClaudeSwitcher.ps1'
    if (-not (Same-Path $PSCommandPath $target)) {
        $text = [IO.File]::ReadAllText($PSCommandPath, [Text.Encoding]::UTF8)
        [IO.File]::WriteAllText($target, $text, (New-Object Text.UTF8Encoding $true))
    }
    $vbs = @'
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\ClaudeSwitcher.ps1""", 0, False
'@
    [IO.File]::WriteAllText((Join-Path $script:InstallDir 'ClaudeSwitcher.vbs'), $vbs.Replace("`r`n", "`n").Replace("`n", "`r`n"), [Text.Encoding]::ASCII)
    try { Save-Ico (Join-Path $script:InstallDir 'ClaudeSwitcher.ico') } catch {}
    New-Shortcut (Startup-Link)
    New-Shortcut (Menu-Link)
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList ('"' + (Join-Path $script:InstallDir 'ClaudeSwitcher.vbs') + '"')
    $claude = $null
    try { $claude = Find-Claude } catch {}
    Write-Host "Claude Switcher installed to $($script:InstallDir)"
    Write-Host "Claude Code: $claude"
    if (-not $Quiet) {
        $msg = "Đã cài xong Claude Switcher.`r`n`r`nIcon hình hai vòng tròn nằm ở khay hệ thống (góc phải dưới thanh Taskbar; nếu không thấy, bấm mũi tên ^ để tìm và kéo nó ra ngoài).`r`n`r`nBấm vào icon để xem usage, thêm tài khoản và đổi tài khoản."
        if (-not $claude) { $msg += "`r`n`r`nLưu ý: chưa tìm thấy Claude Code trên máy này. Cài Claude Code trước rồi bấm Làm mới." }
        [void][Windows.Forms.MessageBox]::Show($msg, 'Claude Switcher', 'OK', 'Information')
    }
}

# ============================================================ main

$script:SelfPath = $PSCommandPath
if ($Install) { Do-Install; exit 0 }
if ($Cmd) { exit (Invoke-Cli) }
if ($Snapshot) { Render-Snapshot $Snapshot; exit 0 }
try {
    Start-Tray
} catch {
    Write-Log ('fatal: ' + $_.Exception.ToString())
    try { [void][Windows.Forms.MessageBox]::Show('Claude Switcher gặp lỗi: ' + $_.Exception.Message, 'Claude Switcher') } catch {}
    exit 1
}
