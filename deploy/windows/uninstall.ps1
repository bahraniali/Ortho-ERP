<#
  Removes what the installer registered with Windows (decisions/0370), run by the uninstaller before it deletes
  the install folder: both services, the firewall rules, the update task and the trusted LAN CA.

  Guarantees: the data folder %ProgramData%\OrthoClinic (.env with APP_KEY, the database, the stored files,
  the certificates and logs) is kept, so installing again picks the clinic up where it was.
  Must never: delete anything under the data folder; fail the uninstall because one part is already gone.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string]$InstallDir,
    [ValidateSet('server', 'client')] [string]$Role = 'server'
)
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'common.ps1')
$P = Get-ClinicPaths -InstallDir $InstallDir

<# .SYNOPSIS Stops and unregisters one WinSW service; a missing one is fine. #>
function Remove-ClinicService {
    param([Parameter(Mandatory)] [string]$Id)
    if ($null -eq (Get-Service -Name $Id -ErrorAction SilentlyContinue)) { return }
    try { Stop-ClinicService -Name $Id } catch { Write-Warning "$Id did not stop: $_" }
    $exe = Join-Path $P.WinSW "$Id.exe"
    if (Test-Path -LiteralPath $exe) { & $exe uninstall } else { & "$env:SystemRoot\System32\sc.exe" delete $Id }
    Write-Step "removed the service $Id"
}

if ($Role -eq 'server') {
    & "$env:SystemRoot\System32\schtasks.exe" /Delete /F /TN $UpdateTask 2>&1 | Out-Null
    Remove-ClinicService -Id $ServerService
    Remove-ClinicService -Id $DbService
    foreach ($name in $FirewallRules) { Remove-NetFirewallRule -Name $name -ErrorAction SilentlyContinue }
}

$store = New-Object Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
$store.Open('ReadWrite')
try {
    foreach ($cert in @($store.Certificates | Where-Object { $_.FriendlyName -eq $CaFriendlyName })) { $store.Remove($cert) }
} finally { $store.Close() }

Write-Step "kept the data folder $($P.Data)"
exit 0
