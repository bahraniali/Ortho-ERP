// Decides whether a TLS certificate presented by the clinic server is the pinned clinic's.
// Rules: a certificate is accepted only when it chains to the pinned CA certificate, that CA's fingerprint is the
// pin, and it is within its dates; the host name is not checked, because the CA is private to this one clinic
// server and the server's own certificate cannot list every name a PC may use (decisions/0371).
// Must never: trust the Windows certificate store instead of the pin, or accept a certificate on a matching
// fingerprint alone without the chain (a fingerprint can be copied, a CA's private key cannot).
using System.Security.Cryptography.X509Certificates;

namespace OrthoClinic.Desktop.Core;

/// <summary>The pin check shared by WebView2 and the shell's own HTTPS calls.</summary>
public static class CertificatePin
{
    /// <summary>
    /// True when <paramref name="serverCertificate"/> was issued by <paramref name="pinnedCa"/> and that CA's
    /// fingerprint is <paramref name="pin"/>. <paramref name="presented"/> are the other certificates the server
    /// sent (may be empty; the pinned CA is enough). Never throws for a bad certificate: it answers false.
    /// </summary>
    public static bool IsTrusted(X509Certificate2 serverCertificate, IEnumerable<X509Certificate2> presented, X509Certificate2 pinnedCa, string pin)
    {
        if (!CaFingerprint.IsValid(pin) || CaFingerprint.Of(pinnedCa) != CaFingerprint.Normalize(pin)) return false;
        using var chain = new X509Chain();
        chain.ChainPolicy.TrustMode = X509ChainTrustMode.CustomRootTrust;
        chain.ChainPolicy.CustomTrustStore.Add(pinnedCa);
        chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck; // a private CA publishes no revocation list
        foreach (var certificate in presented) chain.ChainPolicy.ExtraStore.Add(certificate);
        try
        {
            if (!chain.Build(serverCertificate)) return false;
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            return false;
        }
        var root = chain.ChainElements[^1].Certificate;
        return CaFingerprint.Of(root) == CaFingerprint.Of(pinnedCa);
    }
}
