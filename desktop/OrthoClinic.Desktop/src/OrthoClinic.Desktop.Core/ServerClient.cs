// The shell's own HTTPS calls to the clinic server: the CA certificate on first contact, then the status JSON
// over a connection that only the pinned CA can satisfy (contract 4.5, 13.2).
// Rules: the first fetch of /api/desktop/v1/ca.crt accepts any server certificate because what it returns is
// checked against a fingerprint that came from elsewhere (the QR link, mDNS, or the person comparing the short
// code); every other call is pinned. Short timeouts: the status page polls and must never hang the window.
// Must never: send credentials or cookies (the status endpoint needs none), or follow redirects off the server.
using System.Net.Http.Json;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;

namespace OrthoClinic.Desktop.Core;

/// <summary>Talks to one clinic server.</summary>
public static class ServerClient
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    /// <summary>
    /// The server's CA certificate from GET /api/desktop/v1/ca.crt, not yet trusted: the caller compares
    /// <see cref="CaFingerprint.Of"/> with the pin. Throws <see cref="HttpRequestException"/> (unreachable, not a
    /// clinic server) or <see cref="System.Security.Cryptography.CryptographicException"/> (not a certificate).
    /// </summary>
    public static async Task<X509Certificate2> FetchCaAsync(Uri baseUrl, CancellationToken cancel = default)
    {
        using var handler = new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true, // checked by fingerprint afterwards
        };
        using var http = new HttpClient(handler) { Timeout = Timeout };
        var pem = await http.GetStringAsync(new Uri(baseUrl, "/api/desktop/v1/ca.crt"), cancel).ConfigureAwait(false);
        return X509Certificate2.CreateFromPem(pem);
    }

    /// <summary>An HTTP handler that accepts only certificates issued by <paramref name="pinnedCa"/> with fingerprint <paramref name="pin"/>.</summary>
    public static HttpClientHandler PinnedHandler(X509Certificate2 pinnedCa, string pin) => new()
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        ServerCertificateCustomValidationCallback = (_, certificate, chain, _) =>
            certificate is not null
            && CertificatePin.IsTrusted(certificate, chain?.ChainElements.Select(e => e.Certificate) ?? [], pinnedCa, pin),
    };

    /// <summary>
    /// The status of the server at <paramref name="baseUrl"/> through <paramref name="http"/> (built on
    /// <see cref="PinnedHandler"/>), or null when it cannot be reached, fails the pin or answers something else.
    /// A 503 still carries the status (database down), so its body is read too.
    /// </summary>
    public static async Task<ServerStatus?> GetStatusAsync(HttpClient http, Uri baseUrl, CancellationToken cancel = default)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timeout.CancelAfter(Timeout);
            using var response = await http.GetAsync(new Uri(baseUrl, "/api/desktop/v1/status"), timeout.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode && (int)response.StatusCode != 503) return null;
            return await response.Content.ReadFromJsonAsync<ServerStatus>(timeout.Token).ConfigureAwait(false);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or NotSupportedException)
        {
            return null;
        }
    }
}
