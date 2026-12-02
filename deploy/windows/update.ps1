<#
.SYNOPSIS
  The Windows updater of Ortho Clinic's desktop edition (decisions/0368,
  docs/desktop/contract.md section 13.3): installs a release the Ortho Core agent downloaded and verified,
  with a backup first and an automatic rollback.

.DESCRIPTION
  Run every minute as SYSTEM by the scheduled task OrthoClinicUpdate (made by the installer, set
  to start no second copy while one runs). It does nothing until the agent has written `request`
  into <DATA_DIR>\update-request (beside `<id>.zip` and `<id>.zip.sig`). Then, in order:

    1. takes the request: copies the package and signature into a folder under the install folder
       (writable only by SYSTEM and Administrators) and empties the request folder, refusing links
       and anything but plain files, and never following a link or junction while it deletes;
    2. verifies again, trusting nothing the web app says: the Ed25519 signature with the installed
       app's scripts\verify-release.mjs (never code from the package) against the pinned keys and
       Ortho Core's updates key, each only when nobody but SYSTEM and Administrators can write it;
       the archive holds only app\... and release-requires.json, no path leaves the folder, and
       the version inside is the one requested and newer than the running one;
    3. stops OrthoClinicServer, then `cli desktop-backup:now --reason update` (windows-backup): stopped
       first so no visit or payment written after the dump can be lost by a rollback; no backup,
       no update (the server is started again as it was);
    4. moves app to app.prev, puts the new app in place, starts it and waits up to 120 s for
       /health to answer 200;
    5. on failure: stops it, puts app.prev back, restores the backup taken in step 3 with
       `cli desktop-backup:restore <dump> --yes` (the new version may have migrated the database), starts
       it again;
    6. writes each step to <DATA_DIR>\update-status\result.json, which the agent reports to Core:
       installing, then installed, rolled_back or failed. Messages are fixed codes: no paths,
       secrets or log lines.

  Why a scheduled task and not a command the app runs: the web app faces the network and runs as
  a service account without rights over the install folder. It can only drop files into the
  request folder; this script, with SYSTEM's rights, checks everything there again as if a
  stranger had written it. The same split as the Linux root updater (deploy/ortho-clinic-update.sh).

  The parameters exist so a test or the operator can point it elsewhere; the task runs it with
  the defaults.
#>
param(
    [string]$DataDir = (Join-Path $env:ProgramData 'OrthoClinic'),
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'Ortho Clinic'),
    [string]$ServiceName = 'OrthoClinicServer',
    [int]$HealthSeconds = 120
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$RequestDir = Join-Path $DataDir 'update-request'
$StatusFile = Join-Path $DataDir 'update-status\result.json'
$EnvFile = Join-Path $DataDir 'config\.env'
# Beside result.json, not in logs\: the server's service account writes logs\, and a link it put
# there would turn SYSTEM's append into a write anywhere. update-status\ is SYSTEM's and
# Administrators' alone (installer), like result.json itself.
$LogFile = Join-Path $DataDir 'update-status\update.log'
$KeyFiles = @((Join-Path $DataDir 'config\release-keys.pem'), (Join-Path $DataDir 'config\core-updates-key.pem'))
$Node = Join-Path $InstallDir 'node\node.exe'
$Verifier = Join-Path $InstallDir 'scripts\verify-release.mjs'
$App = Join-Path $InstallDir 'app'
$Prev = Join-Path $InstallDir 'app.prev'
$Work = Join-Path $InstallDir 'update-work'

$script:Id = ''
$script:Version = ''

function Write-Log([string]$Text) {
    New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null
    Add-Content -LiteralPath $LogFile -Value ("{0:u} {1}" -f (Get-Date).ToUniversalTime(), $Text) -Encoding UTF8
}

# The agent reads this file; it is written by a rename so it never sees half of it.
function Write-Status([string]$Status, [string]$Message = '', [switch]$WithVersion) {
    $o = [ordered]@{ id = $script:Id; status = $Status }
    if ($WithVersion -and $script:Version) { $o.version = $script:Version }
    if ($Message) { $o.message = $Message }
    New-Item -ItemType Directory -Force -Path (Split-Path $StatusFile) | Out-Null
    $tmp = "$StatusFile.tmp"
    [IO.File]::WriteAllText($tmp, ($o | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
    Move-Item -Force -LiteralPath $tmp -Destination $StatusFile
    Write-Log "update $($script:Id): $Status $Message"
}

function Read-EnvValue([string]$Key, [string]$Default) {
    if (Test-Path -LiteralPath $EnvFile) {
        foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
            if ($line -match "^\s*$Key\s*=\s*(.*?)\s*$") { return $Matches[1].Trim('"') }
        }
    }
    return $Default
}

function Test-PlainFile([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    return [bool]($item -and -not $item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
}

# A key file counts only when it, and its folder, can be written by nobody but SYSTEM,
# Administrators and TrustedInstaller: otherwise whoever could write it could add a key (the Linux
# updater's "root's alone" rule, decisions/0041).
$TrustedSids = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
# WriteData/AddFile, AppendData/AddSubdirectory, DeleteChild (lets a folder's writer replace the
# key file), Delete, WRITE_DAC, WRITE_OWNER, GENERIC_ALL, GENERIC_WRITE.
$WriteMask = 0x2 -bor 0x4 -bor 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000 -bor 0x40000000
function Test-AdminOnlyWritable([string]$Path) {
    if (-not (Test-PlainFile $Path)) { return $false }
    foreach ($p in @($Path, (Split-Path $Path))) {
        $acl = Get-Acl -LiteralPath $p
        $owner = (New-Object Security.Principal.NTAccount $acl.Owner).Translate([Security.Principal.SecurityIdentifier]).Value
        if ($TrustedSids -notcontains $owner) { return $false }
        foreach ($rule in $acl.Access) {
            if ($rule.AccessControlType -ne 'Allow') { continue }
            if ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
            if (([int64]$rule.FileSystemRights -band $WriteMask) -eq 0) { continue }
            $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
            if ($TrustedSids -notcontains $sid) { return $false }
        }
    }
    return $true
}

# Empties the request folder, which the web app's service account can write. Nothing in it is
# followed: a link or junction is removed itself (Windows PowerShell 5.1's Remove-Item -Recurse
# would delete what a junction points at, as SYSTEM), a real folder by .NET, which removes the
# links inside it without entering them.
function Clear-RequestDir {
    foreach ($item in @(Get-ChildItem -LiteralPath $RequestDir -Force)) {
        $isLink = [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
        if ($item.PSIsContainer) { [IO.Directory]::Delete($item.FullName, -not $isLink) }
        else { [IO.File]::Delete($item.FullName) }
    }
}

function Get-AppVersion([string]$AppDir) {
    return (Get-Content -Raw -LiteralPath (Join-Path $AppDir 'server\package.json') | ConvertFrom-Json).version
}

# x.y.z compared as numbers; a suffix (-rc.1) does not count.
function Compare-Release([string]$A, [string]$B) {
    return ([version]($A -replace '[-+.][A-Za-z].*$', '')).CompareTo([version]($B -replace '[-+.][A-Za-z].*$', ''))
}

function Test-SafeArchive([string]$Zip) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName -replace '\\', '/'
            if ($name.StartsWith('/') -or $name.Contains(':') -or $name -match '(^|/)\.\.(/|$)') { return $false }
            if ($name -ne 'release-requires.json' -and -not $name.StartsWith('app/')) { return $false }
        }
    } finally {
        $archive.Dispose()
    }
    return $true
}

# Windows PowerShell 5.1 turns a native command's stderr into errors, which 'Stop' would throw on.
function Invoke-Cli([string]$AppDir, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $env:ENV_FILE = $EnvFile
    $out = & $Node (Join-Path $AppDir 'server\dist\cli.js') @Arguments 2>&1 | ForEach-Object { "$_" }
    return @{ ok = ($LASTEXITCODE -eq 0); output = @($out) }
}

function Wait-Healthy {
    $ErrorActionPreference = 'Continue'
    $scheme = if (@('1', 'true', 'yes', 'on') -contains (Read-EnvValue 'LAN_TLS' 'on').ToLower()) { 'https' } else { 'http' }
    $url = "${scheme}://127.0.0.1:$(Read-EnvValue 'PORT' '8100')/health"
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    $deadline = (Get-Date).AddSeconds($HealthSeconds)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 3
        # -k on loopback only: nothing is sent and only the status code is read. The certificate is
        # the server's own (lan.ts); checking it here would add nothing.
        $code = & $curl -s -k -o NUL -w '%{http_code}' --max-time 5 $url 2>$null
        if ($code -eq '200') { return $true }
    }
    return $false
}

function Stop-Server {
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    (Get-Service -Name $ServiceName).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
}

function Complete([string]$Status, [string]$Message, [int]$ExitCode) {
    Write-Status $Status $Message -WithVersion:($Status -eq 'installed')
    Remove-Item -Recurse -Force -LiteralPath $Work -ErrorAction SilentlyContinue
    exit $ExitCode
}

# Anything unexpected before the switch: the running app was not touched; start it if it was
# stopped and say the update failed.
trap {
    Write-Log "update $($script:Id): unexpected error: $($_.Exception.GetType().Name)"
    Start-Service -Name $ServiceName -ErrorAction SilentlyContinue
    Complete 'failed' 'updater_error' 1
}

# ---- 1. take the request ----
$request = Join-Path $RequestDir 'request'
if (-not (Test-Path -LiteralPath $request)) { exit 0 }
$requestFolder = Get-Item -LiteralPath $RequestDir -Force
if ($requestFolder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    # The folder itself swapped for a junction: touch nothing behind it.
    Write-Log 'update: the request folder is a link; nothing was taken'
    exit 1
}
if (-not (Test-PlainFile $request)) {
    Write-Log 'update: an unusable request was removed'
    Clear-RequestDir
    exit 1
}
foreach ($line in [IO.File]::ReadAllLines($request)) {
    if ($line -match '^id=([A-Za-z0-9_-]{1,40})$') { $script:Id = $Matches[1] }
    if ($line -match '^version=([0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?)$') { $script:Version = $Matches[1] }
}
$package = Join-Path $RequestDir "$($script:Id).zip"
if (-not $script:Id -or -not $script:Version -or -not (Test-PlainFile $package) -or -not (Test-PlainFile "$package.sig")) {
    Write-Log 'update: an unusable request was removed'
    Clear-RequestDir
    if ($script:Id) { Write-Status 'failed' 'bad_request' }
    exit 1
}
Remove-Item -Recurse -Force -LiteralPath $Work -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$zip = Join-Path $Work 'package.zip'
Copy-Item -LiteralPath $package -Destination $zip
Copy-Item -LiteralPath "$package.sig" -Destination "$zip.sig"
Clear-RequestDir
Write-Status 'installing' 'verifying' -WithVersion

# ---- 2. verify again ----
$keys = @($KeyFiles | Where-Object { Test-AdminOnlyWritable $_ })
if ($keys.Count -eq 0) { Complete 'failed' 'no_trusted_key' 1 }
$verdict = & $Node $Verifier $zip "$zip.sig" @keys
if ($LASTEXITCODE -ne 0) { Complete 'failed' "$verdict" 1 }
if (-not (Test-SafeArchive $zip)) { Complete 'failed' 'unsafe_archive' 1 }
$staged = Join-Path $Work 'new'
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $staged)
if (-not (Test-Path -LiteralPath (Join-Path $staged 'app\server\dist\main.js'))) { Complete 'failed' 'not_a_windows_package' 1 }
if ((Get-AppVersion (Join-Path $staged 'app')) -ne $script:Version) { Complete 'failed' 'version_mismatch' 1 }
if ((Compare-Release $script:Version (Get-AppVersion $App)) -le 0) { Complete 'failed' 'not_newer' 1 }

# ---- 3. stop, then back up ----
Write-Status 'installing' 'backing up' -WithVersion
try {
    Stop-Server
} catch {
    Start-Service -Name $ServiceName -ErrorAction SilentlyContinue
    Complete 'failed' 'service_did_not_stop' 1
}
$backup = Invoke-Cli $App @('desktop-backup:now', '--reason', 'update')
# windows-backup's desktop-backup:now prints the dump's full path; the last one printed is this run's.
$dump = ($backup.output | Select-String -Pattern '([A-Za-z]:\\.*?\.sql\.gz)' | Select-Object -Last 1)
if (-not $backup.ok -or -not $dump) {
    Start-Service -Name $ServiceName
    Complete 'failed' 'backup_failed' 1
}
$dump = $dump.Matches[0].Groups[1].Value

# ---- 4. switch ----
Write-Status 'installing' 'switching' -WithVersion
$switched = $false
try {
    if (Test-Path -LiteralPath $Prev) { Remove-Item -Recurse -Force -LiteralPath $Prev }
    Rename-Item -LiteralPath $App -NewName 'app.prev'
    $switched = $true
    Move-Item -LiteralPath (Join-Path $staged 'app') -Destination $App
    Start-Service -Name $ServiceName
    if (Wait-Healthy) { Complete 'installed' '' 0 }
    Write-Log "update $($script:Id): the new version did not become healthy"
} catch {
    Write-Log "update $($script:Id): switching failed: $($_.Exception.GetType().Name)"
}

# ---- 5. roll back: the previous app and the database as the backup left it ----
try {
    Stop-Server
    # Only this run's app.prev goes back; an older one stays where it is.
    if ($switched) {
        if (Test-Path -LiteralPath $App) { Remove-Item -Recurse -Force -LiteralPath $App }
        Rename-Item -LiteralPath $Prev -NewName 'app'
    }
    $restore = Invoke-Cli $App @('desktop-backup:restore', $dump, '--yes')
    Start-Service -Name $ServiceName
    $healthy = Wait-Healthy
    if ($restore.ok -and $healthy) { Complete 'rolled_back' 'the new version did not start; the previous one and its data are back' 1 }
    Complete 'failed' 'rollback_incomplete' 1
} catch {
    Write-Log "update $($script:Id): rollback failed: $($_.Exception.GetType().Name)"
    Complete 'failed' 'rollback_incomplete' 1
}
