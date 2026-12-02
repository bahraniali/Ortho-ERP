<#
  Shared helpers of the Ortho Clinic Windows installer scripts (decisions/0370, docs/desktop/contract.md 13.1).
  Dot-sourced by install-server.ps1, install-client.ps1 and uninstall.ps1.

  Responsible for: the fixed names (services, ports, database), the folder layout, secrets made with the
  system's cryptographic random generator, reading and merging the .env file, running native programs.
  Guarantees: a secret already in .env is never replaced (APP_KEY seals patients' data and must never change);
  nothing here prints a password or key.
  Must never: delete anything under the data folder, or download or run code from the network.

  Kept ASCII only: Windows PowerShell 5.1 reads a script without a byte order mark as ANSI.
#>

Set-StrictMode -Version 3
# Windows PowerShell 5.1 offers TLS 1.0 by default; Node's HTTPS server takes 1.2 and up.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$script:AppPort = 8100           # contract 13.1: the clinic server's port on the LAN
$script:DbPort = 3307            # contract 13.1: not 3306, so another MySQL on the PC does not collide
$script:DbName = 'ortho_clinic'
$script:DbUser = 'clinic'
$script:DbService = 'OrthoClinicDB'
$script:ServerService = 'OrthoClinicServer'
$script:UpdateTask = 'OrthoClinicUpdate'
$script:FirewallRules = @('OrthoClinic-TCP-8100', 'OrthoClinic-UDP-5353')
$script:CaFriendlyName = 'Ortho Clinic LAN CA'

<#
.SYNOPSIS
  Every folder and file the scripts use, from the install folder. The data folder is
  %ProgramData%\OrthoClinic whatever the install folder is (contract 13.1).
#>
function Get-ClinicPaths {
    param([Parameter(Mandatory)] [string]$InstallDir)
    $data = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'OrthoClinic'
    [pscustomobject]@{
        Install    = $InstallDir
        Data       = $data
        Config     = Join-Path $data 'config'
        EnvFile    = Join-Path $data 'config\.env'
        Db         = Join-Path $data 'db'
        Storage    = Join-Path $data 'storage'
        Tls        = Join-Path $data 'tls'
        Logs       = Join-Path $data 'logs'
        Updates    = Join-Path $data 'updates'
        UpdateRequest = Join-Path $data 'update-request'
        UpdateStatus  = Join-Path $data 'update-status'
        Node       = Join-Path $InstallDir 'node\node.exe'
        MariaBin   = Join-Path $InstallDir 'mariadb\bin'
        ServerDir  = Join-Path $InstallDir 'app\server'
        Cli        = Join-Path $InstallDir 'app\server\dist\cli.js'
        ClientDist = Join-Path $InstallDir 'app\client\dist'
        WinSW      = Join-Path $InstallDir 'winsw'
        Scripts    = Join-Path $InstallDir 'scripts'
        Launcher   = Join-Path $InstallDir 'launcher.ini'
    }
}

<#
.SYNOPSIS
  Prints one progress line into the installer's details list. To the host, not the pipeline, so functions
  that return a value (a URL scheme, the finish page's result) return only that value.
#>
function Write-Step {
    param([string]$Message)
    Write-Host "==> $Message"
}

<#
.SYNOPSIS
  A random string of letters and digits from the system's cryptographic generator. Letters and digits only,
  so it is safe unquoted in .env, in SQL string literals and on a command line.
#>
function New-RandomText {
    param([int]$Length = 32)
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $buffer = New-Object byte[] 1
    $text = New-Object Text.StringBuilder
    while ($text.Length -lt $Length) {
        $rng.GetBytes($buffer)
        # 248 = 4 * 62: bytes above it are dropped so every character is equally likely.
        if ($buffer[0] -lt 248) { [void]$text.Append($alphabet[$buffer[0] % 62]) }
    }
    $rng.Dispose()
    $text.ToString()
}

<# .SYNOPSIS 32 random bytes as base64: the form of APP_KEY that key:generate and install-clinic.sh make. #>
function New-AppKey {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    [Convert]::ToBase64String($bytes)
}

<#
.SYNOPSIS
  The KEY=value lines of an .env file as an ordered table (comments and blank lines skipped). A value in
  matching quotes is returned without them, as Node's process.loadEnvFile reads it: an operator who quoted
  DB_PASSWORD must not get the quotes into the database's password while the server reads it without.
#>
function Read-EnvFile {
    param([Parameter(Mandatory)] [string]$Path)
    $values = [ordered]@{}
    if (-not (Test-Path -LiteralPath $Path)) { return $values }
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
            $key = $Matches[1]
            $value = $Matches[2].Trim()
            if ($value -match '^([''"`])(.*)\1$') { $value = $Matches[2] }
            $values[$key] = $value
        }
    }
    $values
}

<#
.SYNOPSIS
  Writes .env: keys already in the file keep their value unless named in -Replace or empty there (an empty
  APP_KEY= or DB_PASSWORD= line must take the value the caller made, or the database would get a password
  the file does not hold); missing keys are added; lines the installer does not know (an operator's or
  Ortho Core's additions) are kept as they are.
  UTF-8 without a byte order mark and LF line ends: Node's env parser would read a BOM into the first key.
#>
function Write-EnvFile {
    param(
        [Parameter(Mandatory)] [string]$Path,
        [Parameter(Mandatory)] [Collections.Specialized.OrderedDictionary]$Values,
        [string[]]$Replace = @()
    )
    $lines = New-Object Collections.Generic.List[string]
    $seen = @{}
    if (Test-Path -LiteralPath $Path) {
        foreach ($line in [IO.File]::ReadAllLines($Path)) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
                $key = $Matches[1]
                $empty = $Matches[2].Trim() -eq ''
                $seen[$key] = $true
                if ($Values.Contains($key) -and ($empty -or $Replace -contains $key)) { $line = "$key=$($Values[$key])" }
            }
            $lines.Add($line)
        }
    } else {
        $lines.Add('# Ortho Clinic desktop edition, written by the installer (decisions/0370).')
        $lines.Add('# APP_KEY encrypts patients'' national codes, medical notes and files: back it up; never change it.')
    }
    foreach ($key in $Values.Keys) {
        if (-not $seen.ContainsKey($key)) { $lines.Add("$key=$($Values[$key])") }
    }
    $text = ($lines -join "`n") + "`n"
    $temp = "$Path.new"
    [IO.File]::WriteAllText($temp, $text, (New-Object Text.UTF8Encoding $false))
    Move-Item -LiteralPath $temp -Destination $Path -Force
}

<#
.SYNOPSIS
  Runs a native program and throws when it exits with an error. Its output goes to the host (the installer's
  log and the transcript), never into the caller's return value. Its standard error is not turned into
  PowerShell errors: MariaDB's tools print notes there.
#>
function Invoke-Native {
    param([Parameter(Mandatory)] [string]$File, [string[]]$Arguments = @(), [string]$InputText = $null)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($InputText) { $InputText | & $File @Arguments 2>&1 | ForEach-Object { "$_" } | Out-Host }
        else { & $File @Arguments 2>&1 | ForEach-Object { "$_" } | Out-Host }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($code -ne 0) { throw "$([IO.Path]::GetFileName($File)) exited with code $code" }
}

<# .SYNOPSIS Waits until the test block returns true, at most the given seconds; throws naming what it waited for. #>
function Wait-Until {
    param([Parameter(Mandatory)] [scriptblock]$Test, [int]$Seconds = 60, [Parameter(Mandatory)] [string]$What)
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        try { if (& $Test) { return } } catch { }
        Start-Sleep -Seconds 2
    }
    throw "timed out after $Seconds s waiting for $What"
}

<# .SYNOPSIS Stops a Windows service when it exists and waits until it has stopped. #>
function Stop-ClinicService {
    param([Parameter(Mandatory)] [string]$Name)
    $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
    if ($null -eq $service -or $service.Status -eq 'Stopped') { return }
    Write-Step "stopping $Name"
    Stop-Service -Name $Name -Force
    Wait-Until -Seconds 150 -What "$Name to stop" -Test { (Get-Service -Name $Name).Status -eq 'Stopped' }
}
