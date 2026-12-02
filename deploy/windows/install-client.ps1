<#
  Sets up a client PC of the clinic (decisions/0370, docs/desktop/contract.md 13.5), run by the installer as an
  administrator after its files are in place: trusts the clinic server's certificate authority (trust-server.ps1)
  and writes launcher.ini, which OrthoClinic.exe opens (the WinUI shell when installed, else Edge app mode).
  Writes url to -ResultFile for the finish page.

  An empty -Server on a PC that already has launcher.ini (the same installer run again, or a newer one) keeps
  the address and the trust it has.
  Must never: install a server, a database or a service on a client PC; trust a certificate whose fingerprint
  does not match.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string]$InstallDir,
    [string]$Server = '',
    [string]$Fingerprint = '',
    [string]$ResultFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$P = Get-ClinicPaths -InstallDir $InstallDir

<# .SYNOPSIS The address in launcher.ini, or '' when there is none. #>
function Get-SavedUrl {
    if (-not (Test-Path -LiteralPath $P.Launcher)) { return '' }
    $line = Get-Content -LiteralPath $P.Launcher | Where-Object { $_ -match '^url=' } | Select-Object -First 1
    if ($line) { $line.Substring(4) } else { '' }
}

<#
.SYNOPSIS
  The clinic server's base URL. An explicit http:// address is taken as typed, without a certificate: a server
  built without windows-runtime's LAN certificate answers over http only.
#>
function Resolve-ServerUrl {
    param([Parameter(Mandatory)] [string]$Address)
    $text = $Address.Trim().TrimEnd('/')
    if ($text -match '^http://') { return $text }
    if ($text -notmatch '^[a-z]+://') { $text = "https://$text" }
    $uri = [Uri]$text
    $port = if ($text -match '^https://[^/]+:\d+') { $uri.Port } else { $AppPort }
    "https://$($uri.Host):$port"
}

try {
    if (-not $Server) {
        $url = Get-SavedUrl
        if (-not $url) { throw 'no clinic server address was given' }
        Write-Step "keeping the clinic server $url"
    } else {
        $url = Resolve-ServerUrl -Address $Server
        if ($url.StartsWith('https://')) {
            Write-Step "trusting the clinic server $url"
            & (Join-Path $PSScriptRoot 'trust-server.ps1') -Server $url -Fingerprint $Fingerprint
            if ($LASTEXITCODE -ne 0) { throw "trust-server.ps1 failed with code $LASTEXITCODE" }
        } else {
            Write-Warning "$url is plain http: nothing to trust, and traffic on the LAN is not encrypted"
        }
        Set-Content -LiteralPath $P.Launcher -Encoding ASCII -Value @('[server]', "url=$url")
    }
    if ($ResultFile) { Set-Content -LiteralPath $ResultFile -Encoding ASCII -Value @('[result]', "url=$url") }
    Write-Step 'done'
    exit 0
} catch {
    Write-Output "ERROR: $_"
    exit 1
}
