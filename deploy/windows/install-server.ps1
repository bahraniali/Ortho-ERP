<#
  Sets up the clinic server PC (decisions/0370, docs/desktop/contract.md 13.1), run by the installer as an
  administrator: -Stage Stop before the files are replaced, -Stage Install after.

  Install: the data folder %ProgramData%\OrthoClinic (SYSTEM and Administrators only), .env with fresh secrets
  (only when there is none), MariaDB's data folder and its service OrthoClinicDB on 127.0.0.1:3307 with random
  root and app passwords, the database and its user, the migrations, the LAN certificate (trusted on this PC),
  the firewall rule (private networks only), the app's service OrthoClinicServer, the update task when the
  Windows updater is installed, and launcher.ini. Writes install_key and url to -ResultFile for the finish page.
  Stop: a backup with the installed app (when it can) and both services stopped, so files can be replaced.

  Guarantees: running it again (a repair or a newer version) keeps .env's secrets, the database and the stored
  files; every step is safe to repeat.
  Must never: delete or overwrite the data folder's database, storage or secrets; open the app or database to
  public networks; print a password or key.
#>
[CmdletBinding()]
param(
    [ValidateSet('Stop', 'Install')] [string]$Stage = 'Install',
    [Parameter(Mandatory)] [string]$InstallDir,
    [string]$ResultFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$P = Get-ClinicPaths -InstallDir $InstallDir

<# .SYNOPSIS Runs the installed app's command line (node app\server\dist\cli.js) with the clinic's .env. #>
function Invoke-ClinicCli {
    param([Parameter(Mandatory)] [string[]]$Arguments)
    $env:ENV_FILE = $P.EnvFile
    $env:NODE_ENV = 'production'
    Push-Location $P.ServerDir
    try { Invoke-Native -File $P.Node -Arguments (@($P.Cli) + $Arguments) } finally { Pop-Location }
}

<#
.SYNOPSIS
  Before files are replaced: a backup by the installed app (windows-backup's desktop-backup:now; a failure is a
  warning, since the installer never touches the database and the operator may have no backup folder yet),
  then both services stopped so node.exe and mysqld.exe are not locked.
#>
function Stop-Clinic {
    $server = Get-Service -Name $ServerService -ErrorAction SilentlyContinue
    if ($null -ne $server -and $server.Status -eq 'Running' -and (Test-Path -LiteralPath $P.Cli)) {
        Write-Step 'backup before the update'
        try { Invoke-ClinicCli -Arguments @('desktop-backup:now', '--reason', 'update') } catch { Write-Warning "backup skipped: $_" }
    }
    Stop-ClinicService -Name $ServerService
    Stop-ClinicService -Name $DbService
}

<#
.SYNOPSIS
  The data folder and its sub-folders, readable only by SYSTEM (the services run as LocalSystem) and the
  Administrators group: it holds .env with APP_KEY and the database files. SIDs, not names, because a Persian
  Windows names the groups in Persian.
#>
function Initialize-DataFolder {
    # Not db\: mariadb-install-db makes it and refuses a folder that already exists with anything in it.
    # The update folders are windows-runtime's (decisions/0368): the Core agent reports no_updater without them.
    foreach ($dir in @($P.Data, $P.Config, $P.Storage, $P.Tls, $P.Logs, $P.Updates, $P.UpdateRequest, $P.UpdateStatus)) {
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    }
    $icacls = "$env:SystemRoot\System32\icacls.exe"
    Invoke-Native -File $icacls -Arguments @($P.Data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/Q') | Out-Null
    # Owned by Administrators, not the admin who ran the setup: update.ps1 trusts a key file only when it and
    # its folder are owned by SYSTEM, Administrators or TrustedInstaller (decisions/0368), and an owner keeps
    # the right to change the ACL.
    Invoke-Native -File $icacls -Arguments @($P.Data, '/setowner', '*S-1-5-32-544', '/Q') | Out-Null
    Invoke-Native -File $icacls -Arguments @($P.Config, '/setowner', '*S-1-5-32-544', '/T', '/C', '/Q') | Out-Null
}

<#
.SYNOPSIS
  .env (contract 13.1). Secrets are made only when the file has none; the paths and fixed settings are
  rewritten every time, so a newer installer or a moved install folder corrects them.
#>
function Write-ClinicEnv {
    $old = Read-EnvFile -Path $P.EnvFile
    $keep = { param($key, $make) if ($old.Contains($key) -and $old[$key] -ne '') { $old[$key] } else { & $make } }
    $envValues = [ordered]@{
        EDITION          = 'desktop'
        NODE_ENV         = 'production'
        APP_KEY          = (& $keep 'APP_KEY' { New-AppKey })
        INSTALL_KEY      = (& $keep 'INSTALL_KEY' { New-RandomText 12 })
        DB_HOST          = '127.0.0.1'
        DB_PORT          = "$DbPort"
        DB_DATABASE      = $DbName
        DB_USERNAME      = $DbUser
        DB_PASSWORD      = (& $keep 'DB_PASSWORD' { New-RandomText 32 })
        DB_ROOT_PASSWORD = (& $keep 'DB_ROOT_PASSWORD' { New-RandomText 32 })
        DATA_DIR         = $P.Data
        PORT             = "$AppPort"
        SMS_DRIVER       = 'off'
        PAYMENT_DRIVER   = 'zarinpal'
        CLIENT_DIR       = $P.ClientDist
        MARIADB_BIN_DIR  = $P.MariaBin
        RUN_WORKER       = 'true'
        # Not in contract 13.1's list, but the values it gives as desktop defaults (edition's HOST, windows-runtime's
        # STORAGE_DIR). Written so a build without those streams never keeps patients' files inside the install
        # folder, which every setup run and update replaces, nor listens on loopback only (development team,
        # 2026-11-07). Kept when present, so an operator who moved the storage keeps it.
        HOST             = '0.0.0.0'
        STORAGE_DIR      = $P.Storage
    }
    $managed = @('EDITION', 'NODE_ENV', 'DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_USERNAME', 'DATA_DIR', 'PORT', 'CLIENT_DIR', 'MARIADB_BIN_DIR')
    Write-EnvFile -Path $P.EnvFile -Values $envValues -Replace $managed
    $envValues
}

<# .SYNOPSIS A path for my.ini, which reads backslashes as escapes. #>
function ConvertTo-IniPath([string]$Path) { $Path -replace '\\', '/' }

<#
.SYNOPSIS
  MariaDB's data folder (made once, with the root password) and my.ini (rewritten every time): loopback only,
  utf8mb4 like the cloud servers, a buffer pool sized for the 8 GB PC of the owner's hardware note.
#>
function Initialize-Database {
    param([Parameter(Mandatory)] [string]$RootPassword)
    if (-not (Test-Path -LiteralPath (Join-Path $P.Db 'mysql'))) {
        Write-Step 'creating the database folder'
        Invoke-Native -File (Join-Path $P.MariaBin 'mariadb-install-db.exe') -Arguments @("--datadir=$($P.Db)", "--password=$RootPassword", "--port=$DbPort")
    }
    $ini = @(
        '# Written by the Ortho Clinic installer on every install (decisions/0370); local changes are lost.'
        '[mysqld]'
        "basedir=$(ConvertTo-IniPath (Join-Path $P.Install 'mariadb'))"
        "datadir=$(ConvertTo-IniPath $P.Db)"
        "port=$DbPort"
        'bind-address=127.0.0.1'
        'character-set-server=utf8mb4'
        'collation-server=utf8mb4_unicode_ci'
        'innodb_buffer_pool_size=512M'
        'max_allowed_packet=64M'
        '[client]'
        "port=$DbPort"
        "plugin-dir=$(ConvertTo-IniPath (Join-Path $P.Install 'mariadb\lib\plugin'))"
    ) -join "`r`n"
    [IO.File]::WriteAllText((Join-Path $P.Db 'my.ini'), $ini + "`r`n", (New-Object Text.UTF8Encoding $false))
}

<#
.SYNOPSIS
  WinSW's XML for one service (contract 13.1: winsw\<id>.exe beside winsw\<id>.xml). WinSW reads the XML at
  every start, so a newer installer's settings apply without reinstalling the service.
#>
function Write-ServiceXml {
    param([string]$Id, [string]$Name, [string]$Description, [string]$Executable, [string]$Arguments,
          [string]$WorkingDirectory = '', [hashtable]$Environment = @{}, [string]$DependsOn = '', [int]$StopSeconds = 30)
    $e = { param($s) [Security.SecurityElement]::Escape($s) }
    $lines = @(
        '<service>'
        "  <id>$Id</id>"
        "  <name>$(& $e $Name)</name>"
        "  <description>$(& $e $Description)</description>"
        "  <executable>$(& $e $Executable)</executable>"
        "  <arguments>$(& $e $Arguments)</arguments>"
        '  <startmode>Automatic</startmode>'
        "  <stoptimeout>$StopSeconds sec</stoptimeout>"
        '  <onfailure action="restart" delay="10 sec"/>'
        '  <onfailure action="restart" delay="60 sec"/>'
        '  <resetfailure>1 hour</resetfailure>'
        "  <logpath>$(& $e $P.Logs)</logpath>"
        '  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>5</keepFiles></log>'
    )
    if ($WorkingDirectory) { $lines += "  <workingdirectory>$(& $e $WorkingDirectory)</workingdirectory>" }
    if ($DependsOn) { $lines += "  <depend>$DependsOn</depend>" }
    foreach ($key in $Environment.Keys) { $lines += "  <env name=`"$key`" value=`"$(& $e $Environment[$key])`"/>" }
    $lines += '</service>'
    [IO.File]::WriteAllText((Join-Path $P.WinSW "$Id.xml"), ($lines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding $false))
}

<# .SYNOPSIS Copies WinSW under the service's name, writes nothing else, and registers the service once. #>
function Install-WinSWService {
    param([Parameter(Mandatory)] [string]$Id)
    $exe = Join-Path $P.WinSW "$Id.exe"
    Copy-Item -LiteralPath (Join-Path $P.WinSW 'WinSW.exe') -Destination $exe -Force
    if ($null -eq (Get-Service -Name $Id -ErrorAction SilentlyContinue)) {
        Write-Step "registering the service $Id"
        Invoke-Native -File $exe -Arguments @('install')
    }
}

<# .SYNOPSIS Starts the database service and waits until it answers a ping. #>
function Start-Database {
    param([Parameter(Mandatory)] [string]$RootPassword)
    Write-Step 'starting the database'
    Start-Service -Name $DbService
    $admin = Join-Path $P.MariaBin 'mariadb-admin.exe'
    $env:MYSQL_PWD = $RootPassword
    try {
        Wait-Until -Seconds 90 -What 'the database' -Test {
            & $admin '-uroot' '-h127.0.0.1' "-P$DbPort" '--protocol=TCP' 'ping' 2>&1 | Out-Null
            $LASTEXITCODE -eq 0
        }
    } finally { Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue }
}

<#
.SYNOPSIS
  mariadb-upgrade (a no-op unless the bundled MariaDB is newer than the data folder), then the database and the
  app's user, whose password is set again from .env each time so the two can never drift apart.
  The password is passed in MYSQL_PWD, never on a command line other users could list.
#>
function Initialize-Schema {
    param([Parameter(Mandatory)] [string]$RootPassword, [Parameter(Mandatory)] [string]$AppPassword)
    $connect = @('-uroot', '-h127.0.0.1', "-P$DbPort", '--protocol=TCP')
    $env:MYSQL_PWD = $RootPassword
    try {
        Write-Step 'checking the database version'
        Invoke-Native -File (Join-Path $P.MariaBin 'mariadb-upgrade.exe') -Arguments ($connect + @('--silent'))
        Write-Step 'creating the database and its user'
        $sql = @(
            "CREATE DATABASE IF NOT EXISTS $DbName CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
            "CREATE USER IF NOT EXISTS '$DbUser'@'127.0.0.1' IDENTIFIED BY '$AppPassword';"
            "CREATE USER IF NOT EXISTS '$DbUser'@'localhost' IDENTIFIED BY '$AppPassword';"
            "ALTER USER '$DbUser'@'127.0.0.1' IDENTIFIED BY '$AppPassword';"
            "ALTER USER '$DbUser'@'localhost' IDENTIFIED BY '$AppPassword';"
            "GRANT ALL PRIVILEGES ON $DbName.* TO '$DbUser'@'127.0.0.1';"
            "GRANT ALL PRIVILEGES ON $DbName.* TO '$DbUser'@'localhost';"
            'FLUSH PRIVILEGES;'
        ) -join "`n"
        Invoke-Native -File (Join-Path $P.MariaBin 'mariadb.exe') -Arguments $connect -InputText $sql
    } finally { Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue }
}

<#
.SYNOPSIS
  The LAN certificates by windows-runtime's `cli lan:cert`, and their CA trusted on this PC so the browser and
  the shell open https://localhost:8100 without a warning. Returns the URL scheme: http when the installed app
  has no lan:cert (windows-runtime not in this build), so the installer still finishes.
#>
function Initialize-LanTls {
    try { Invoke-ClinicCli -Arguments @('lan:cert') } catch { Write-Warning "no LAN certificate ($_); the server answers over http"; return 'http' }
    $ca = Join-Path $P.Tls 'ca.crt'
    if (-not (Test-Path -LiteralPath $ca)) { Write-Warning 'lan:cert made no ca.crt; the server answers over http'; return 'http' }
    Invoke-Native -File "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Arguments @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'trust-server.ps1'), '-CaFile', $ca)
    'https'
}

<#
.SYNOPSIS
  Inbound TCP 8100 (the app) and UDP 5353 (mDNS discovery) on private networks only (owner's decision
  2026-11-07 via contract 13.1): a clinic PC on a cafe's or a public network must not be reachable.
#>
function Set-ClinicFirewall {
    Write-Step 'firewall rules (private networks only)'
    foreach ($name in $FirewallRules) { Remove-NetFirewallRule -Name $name -ErrorAction SilentlyContinue }
    New-NetFirewallRule -Name 'OrthoClinic-TCP-8100' -DisplayName 'Ortho Clinic (TCP 8100)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $AppPort -Profile Private | Out-Null
    New-NetFirewallRule -Name 'OrthoClinic-UDP-5353' -DisplayName 'Ortho Clinic discovery (UDP 5353)' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 5353 -Profile Private | Out-Null
}

<#
.SYNOPSIS
  The scheduled task that runs windows-runtime's update.ps1 every minute as SYSTEM (contract 13.3), only when
  that script is in this build. Registered from a task XML, not schtasks /TR: Windows PowerShell 5.1 passes a
  /TR value with quotes inside it (the quoted powershell.exe and script paths) split at the spaces, and
  Register-ScheduledTask's endless repetition fails on some Windows 10 builds. The XML also lets it run on
  battery (a laptop as the clinic server) and never starts a second copy while an update is still running.
  -InstallDir is passed because update.ps1's default is %ProgramFiles%, not where this PC installed it.
#>
function Register-UpdateTask {
    $script = Join-Path $P.Scripts 'update.ps1'
    if (-not (Test-Path -LiteralPath $script)) { Write-Warning 'no update.ps1 in this build: updates from Ortho Core are not installed on this PC'; return }
    Write-Step 'update task'
    $e = { param($s) [Security.SecurityElement]::Escape($s) }
    $powershell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    # TrimEnd: a backslash before the closing quote would escape it on the command line.
    $arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -InstallDir `"$($P.Install.TrimEnd('\'))`""
    $xml = @(
        '<?xml version="1.0" encoding="UTF-16"?>'
        '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">'
        '  <RegistrationInfo><Description>Installs Ortho Clinic updates handed over by the Ortho Core agent (decisions/0368).</Description></RegistrationInfo>'
        '  <Triggers><TimeTrigger><StartBoundary>2026-01-01T00:00:00</StartBoundary><Repetition><Interval>PT1M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><Enabled>true</Enabled></TimeTrigger></Triggers>'
        '  <Principals><Principal id="System"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>'
        '  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT1H</ExecutionTimeLimit><Enabled>true</Enabled></Settings>'
        "  <Actions Context=`"System`"><Exec><Command>$(& $e $powershell)</Command><Arguments>$(& $e $arguments)</Arguments></Exec></Actions>"
        '</Task>'
    ) -join "`r`n"
    $file = Join-Path $P.Config 'update-task.xml'
    [IO.File]::WriteAllText($file, $xml, [Text.Encoding]::Unicode)
    try {
        Invoke-Native -File "$env:SystemRoot\System32\schtasks.exe" -Arguments @('/Create', '/F', '/TN', $UpdateTask, '/XML', $file) | Out-Null
    } finally { Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue }
}

<# .SYNOPSIS The whole server set-up; returns what the finish page shows. #>
function Install-Clinic {
    Initialize-DataFolder
    Start-Transcript -Path (Join-Path $P.Logs ("install-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))) | Out-Null
    try {
        Write-Step 'settings (.env)'
        $settings = Write-ClinicEnv
        Copy-Item -LiteralPath (Join-Path $P.Scripts 'release-keys.pem') -Destination (Join-Path $P.Config 'release-keys.pem') -Force
        Invoke-Native -File "$env:SystemRoot\System32\icacls.exe" -Arguments @((Join-Path $P.Config 'release-keys.pem'), '/setowner', '*S-1-5-32-544', '/Q') | Out-Null
        Initialize-Database -RootPassword $settings.DB_ROOT_PASSWORD
        Write-ServiceXml -Id $DbService -Name 'Ortho Clinic database' -StopSeconds 120 `
            -Description 'MariaDB of Ortho Clinic on 127.0.0.1:3307 (installed by the Ortho Clinic installer).' `
            -Executable (Join-Path $P.MariaBin 'mysqld.exe') -Arguments "--defaults-file=`"$(Join-Path $P.Db 'my.ini')`" --console"
        Install-WinSWService -Id $DbService
        Start-Database -RootPassword $settings.DB_ROOT_PASSWORD
        Initialize-Schema -RootPassword $settings.DB_ROOT_PASSWORD -AppPassword $settings.DB_PASSWORD
        Write-Step 'migrations'
        Invoke-ClinicCli -Arguments @('migrate')
        $scheme = Initialize-LanTls
        Set-ClinicFirewall
        Write-ServiceXml -Id $ServerService -Name 'Ortho Clinic' -DependsOn $DbService `
            -Description 'The Ortho Clinic server for this clinic''s PCs (installed by the Ortho Clinic installer).' `
            -Executable $P.Node -Arguments "`"$($P.ServerDir)\dist\main.js`"" -WorkingDirectory $P.ServerDir `
            -Environment @{ ENV_FILE = $P.EnvFile; NODE_ENV = 'production' }
        Install-WinSWService -Id $ServerService
        Write-Step 'starting Ortho Clinic'
        Start-Service -Name $ServerService
        $url = "${scheme}://localhost:$AppPort"
        Wait-Until -Seconds 120 -What 'Ortho Clinic to answer' -Test { (Invoke-WebRequest -UseBasicParsing -Uri "$url/up" -TimeoutSec 5).StatusCode -eq 200 }
        Register-UpdateTask
        Set-Content -LiteralPath $P.Launcher -Encoding ASCII -Value @('[server]', "url=$url")
        [pscustomobject]@{ InstallKey = $settings.INSTALL_KEY; Url = $url }
    } finally {
        Stop-Transcript | Out-Null
    }
}

try {
    if ($Stage -eq 'Stop') { Stop-Clinic; exit 0 }
    $result = Install-Clinic
    if ($ResultFile) { Set-Content -LiteralPath $ResultFile -Encoding ASCII -Value @('[result]', "install_key=$($result.InstallKey)", "url=$($result.Url)") }
    Write-Step 'done'
    exit 0
} catch {
    Write-Output "ERROR: $_"
    exit 1
}
