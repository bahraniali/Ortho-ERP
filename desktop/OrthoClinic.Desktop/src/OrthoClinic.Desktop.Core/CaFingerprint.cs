// The clinic server's pin: the SHA-256 of its private CA certificate (docs/desktop/contract.md 13.2).
// Rules: the pin is the CA's, never the server certificate's, so the server may reissue its own certificate
// (new IP address, renewal) without breaking any PC; the canonical form is 64 lowercase hex characters.
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace OrthoClinic.Desktop.Core;

/// <summary>Computes, checks and displays CA fingerprints.</summary>
public static class CaFingerprint
{
    /// <summary>The fingerprint of <paramref name="certificate"/>: lowercase hex SHA-256 of its DER bytes.</summary>
    public static string Of(X509Certificate2 certificate) =>
        Convert.ToHexString(SHA256.HashData(certificate.RawData)).ToLowerInvariant();

    /// <summary>True when <paramref name="text"/> is a fingerprint in any accepted spelling (see <see cref="Normalize"/>).</summary>
    public static bool IsValid(string? text) => TryNormalize(text, out _);

    /// <summary>
    /// The canonical form of a fingerprint written as «AB:CD:…», with spaces or dashes, in either case.
    /// Throws <see cref="FormatException"/> when it is not 32 bytes of hex.
    /// </summary>
    public static string Normalize(string text) =>
        TryNormalize(text, out var hex) ? hex : throw new FormatException("اثر انگشت گواهی سرور معتبر نیست.");

    /// <summary>"AB:CD:EF:…": upper-case hex in pairs, as «سرور مطب» shows it.</summary>
    public static string Grouped(string hex) =>
        string.Join(':', Enumerable.Range(0, hex.Length / 2).Select(i => hex.Substring(i * 2, 2).ToUpperInvariant()));

    /// <summary>
    /// "AB:CD:EF:12:34:56:78:9A": the first 16 hex characters, which a person compares with «سرور مطب» before a
    /// PC trusts a server it did not get from a QR picture. 16, not the installer's 8, because the full fingerprint
    /// is public (mDNS TXT, the QR, /ca.crt): an impostor on the LAN can make a CA whose first 32 bits match in
    /// minutes on one GPU, while 64 bits are out of reach (review 2026-11-07).
    /// </summary>
    public static string ShortCode(string hex) => Grouped(hex[..ShortCodeLength]);

    /// <summary>How many hex characters of the fingerprint a person compares.</summary>
    public const int ShortCodeLength = 16;

    private static bool TryNormalize(string? text, out string hex)
    {
        hex = new string((text ?? "").Where(c => c is not (':' or ' ' or '-')).ToArray()).ToLowerInvariant();
        return hex.Length == 64 && hex.All(Uri.IsHexDigit);
    }
}
