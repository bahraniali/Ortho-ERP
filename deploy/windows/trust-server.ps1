<#
  Trusts a clinic server's LAN certificate authority on this PC (decisions/0370, docs/desktop/contract.md 13.5),
  so Edge, any browser and the shell open https://<server>:8100 without a warning.

  Two ways in:
    -Server <address> -Fingerprint <first 16+ hex>   a client PC: fetches /api/desktop/v1/ca.crt from the
                                                    address the user typed and compares the SHA-256 of the
                                                    certificate (DER) with what the user read on the server's
                                                    Settings > Server page; -CheckOnly stops before importing.
    -CaFile <path>                                  the server PC itself: its own tls\ca.crt, no network.
  Imports into LocalMachine\Root with the friendly name "Ortho Clinic LAN CA" (uninstall.ps1 removes it by it).

  Exit codes, read by the installer: 0 trusted (or checked), 2 server unreachable or no certificate there,
  3 fingerprint mismatch, 4 bad input.
  Must never: import a certificate whose fingerprint does not match, or one that is not a CA certificate.
  Self-contained (no common.ps1): the installer runs it from its temporary folder while the user is still on
  the address page.
#>
[CmdletBinding()]
param(
    [string]$Server = '',
    [string]$Fingerprint = '',
    [string]$CaFile = '',
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

<#
.SYNOPSIS
  https://host:8100 from what the user typed ("192.168.1.10", "clinic-pc:8100", "https://clinic-pc.local/").
  Throws on anything that is not a bare address.
#>
function ConvertTo-ServerUrl {
    param([Parameter(Mandatory)] [string]$Address)
    $text = $Address.Trim()
    if ($text -notmatch '^[a-z]+://') { $text = "https://$text" }
    $uri = [Uri]$text
    if ($uri.Scheme -ne 'https') { throw 'only https addresses carry a certificate to trust' }
    $port = if ($text -match '^https://[^/]+:\d+') { $uri.Port } else { 8100 }
    "https://$($uri.Host):$port"
}

<#
.SYNOPSIS
  Downloads the CA certificate without checking the server's certificate: it cannot be trusted yet, which is
  why the fingerprint the user read on the server is compared next. Only this one request skips the check.
#>
function Get-ServerCa {
    param([Parameter(Mandatory)] [string]$Url)
    if (-not ('OrthoClinicAcceptAny' -as [type])) {
        Add-Type -TypeDefinition @'
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
public static class OrthoClinicAcceptAny {
    public static bool Accept(object s, X509Certificate c, X509Chain ch, SslPolicyErrors e) { return true; }
}
'@
    }
    $request = [Net.HttpWebRequest]::Create("$Url/api/desktop/v1/ca.crt")
    $request.Timeout = 10000
    $request.ServerCertificateValidationCallback = [Delegate]::CreateDelegate([Net.Security.RemoteCertificateValidationCallback], [OrthoClinicAcceptAny], 'Accept')
    $response = $request.GetResponse()
    try {
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        $reader.ReadToEnd()
    } finally { $response.Close() }
}

<# .SYNOPSIS The certificate in a PEM text (the first CERTIFICATE block). #>
function ConvertFrom-Pem {
    param([Parameter(Mandatory)] [string]$Pem)
    if ($Pem -notmatch '-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----') { throw 'not a PEM certificate' }
    $der = [Convert]::FromBase64String(($Matches[1] -replace '\s', ''))
    New-Object Security.Cryptography.X509Certificates.X509Certificate2 (, $der)
}

<# .SYNOPSIS Lowercase hex SHA-256 of the certificate's DER: the fingerprint windows-runtime shows (contract 13.2). #>
function Get-Fingerprint {
    param([Parameter(Mandatory)] [Security.Cryptography.X509Certificates.X509Certificate2]$Certificate)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { (($sha.ComputeHash($Certificate.RawData) | ForEach-Object { $_.ToString('x2') }) -join '') } finally { $sha.Dispose() }
}

<# .SYNOPSIS True when the certificate says it is a certificate authority (basic constraints CA=true). #>
function Test-IsCa {
    param([Parameter(Mandatory)] [Security.Cryptography.X509Certificates.X509Certificate2]$Certificate)
    foreach ($ext in $Certificate.Extensions) {
        if ($ext -is [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]) { return $ext.CertificateAuthority }
    }
    $false
}

<# .SYNOPSIS Adds the certificate to LocalMachine\Root (replacing an older copy of the same one). #>
function Add-TrustedCa {
    param([Parameter(Mandatory)] [Security.Cryptography.X509Certificates.X509Certificate2]$Certificate)
    $Certificate.FriendlyName = 'Ortho Clinic LAN CA'
    $store = New-Object Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
    $store.Open('ReadWrite')
    try { $store.Add($Certificate) } finally { $store.Close() }
}

try {
    if ($CaFile) {
        $certificate = ConvertFrom-Pem -Pem ([IO.File]::ReadAllText($CaFile))
    } else {
        $wanted = ($Fingerprint -replace '[\s:]', '').ToLowerInvariant()
        # 16, not 8: the full fingerprint is public (mDNS, QR, /ca.crt) and 32 bits can be forged in minutes (decisions/0371).
        if ($wanted -notmatch '^[0-9a-f]{16,64}$') { Write-Output 'ERROR: the fingerprint needs at least its first 16 hex characters'; exit 4 }
        try { $url = ConvertTo-ServerUrl -Address $Server } catch { Write-Output "ERROR: bad address: $_"; exit 4 }
        try { $certificate = ConvertFrom-Pem -Pem (Get-ServerCa -Url $url) } catch { Write-Output "ERROR: cannot reach $url : $_"; exit 2 }
        $actual = Get-Fingerprint -Certificate $certificate
        # The server's own value is not printed: someone reading the log should check the fingerprint on the
        # server, not copy what a possibly impostor server presented.
        if (-not $actual.StartsWith($wanted)) { Write-Output 'ERROR: fingerprint mismatch'; exit 3 }
    }
    if (-not (Test-IsCa -Certificate $certificate)) { Write-Output 'ERROR: the certificate is not a CA certificate'; exit 3 }
    if ($CheckOnly) { Write-Output 'fingerprint matches'; exit 0 }
    Add-TrustedCa -Certificate $certificate
    Write-Output "trusted the clinic server's CA ($((Get-Fingerprint -Certificate $certificate).Substring(0, 8))...)"
    exit 0
} catch {
    Write-Output "ERROR: $_"
    exit 4
}
