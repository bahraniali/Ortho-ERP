// Turns what a person gives the shell (a found server, the QR link, a typed address) into one target to connect to.
// Rules: the clinic server is always https on the LAN (contract 13.2), port 8100 unless another is written; the
// QR / link form is `orthoclinic://connect?url=<https://ip:port>&fp=<hex>&id=<server_id>`; a target without a
// fingerprint, or one that came from outside the shell (mDNS, an orthoclinic:// link a web page can open), must be
// confirmed by a person (its CA's short code) before it is pinned.
// Must never: accept http, a path, or credentials in the address.
using System.Web;

namespace OrthoClinic.Desktop.Core;

/// <summary>A clinic server to connect to. <see cref="Fingerprint"/> is null when nobody vouched for it yet.</summary>
/// <param name="Url">Base URL, always https://host:port/.</param>
/// <param name="Fingerprint">The CA fingerprint (canonical hex) from the QR link or mDNS, or null for a typed address.</param>
/// <param name="ServerId">The server's id (deployment.server_id) when known.</param>
/// <param name="Name">What to show: the clinic's name from mDNS, else the address.</param>
public sealed record ConnectTarget(Uri Url, string? Fingerprint, string? ServerId, string Name);

/// <summary>Parses connect links and typed addresses.</summary>
public static class ConnectAddress
{
    /// <summary>The clinic server's port when an address names none (contract 13.1: PORT=8100).</summary>
    public const int DefaultPort = 8100;

    /// <summary>The URI scheme the shell registers for the QR link.</summary>
    public const string LinkScheme = "orthoclinic";

    /// <summary>
    /// A target from a typed text: an `orthoclinic://connect?…` link, `https://host[:port]`, or a bare
    /// `host[:port]` / IP. Throws <see cref="FormatException"/> with a Persian message the page shows as is.
    /// </summary>
    public static ConnectTarget Parse(string text)
    {
        var trimmed = text.Trim();
        if (trimmed.Length == 0) throw new FormatException("نشانی سرور مطب را بنویسید.");
        if (trimmed.StartsWith(LinkScheme + ":", StringComparison.OrdinalIgnoreCase)) return ParseLink(trimmed);
        var url = BaseUrl(trimmed);
        return new ConnectTarget(url, null, null, url.Authority);
    }

    /// <summary>
    /// A target from the QR link of «سرور مطب». The fingerprint is required (the link is what vouches for the
    /// server). Throws <see cref="FormatException"/> for anything else.
    /// </summary>
    public static ConnectTarget ParseLink(string link)
    {
        if (!Uri.TryCreate(link.Trim(), UriKind.Absolute, out var uri)
            || !uri.Scheme.Equals(LinkScheme, StringComparison.OrdinalIgnoreCase)
            || !uri.Host.Equals("connect", StringComparison.OrdinalIgnoreCase))
            throw new FormatException("این پیوند، پیوند اتصال به سرور مطب نیست.");
        var query = HttpUtility.ParseQueryString(uri.Query);
        var url = BaseUrl(query["url"] ?? throw new FormatException("پیوند اتصال نشانی سرور ندارد."));
        var fingerprint = CaFingerprint.Normalize(query["fp"] ?? "");
        var id = string.IsNullOrWhiteSpace(query["id"]) ? null : query["id"];
        return new ConnectTarget(url, fingerprint, id, url.Authority);
    }

    /// <summary>`https://host:port/` from an address with or without the scheme; throws <see cref="FormatException"/>.</summary>
    public static Uri BaseUrl(string address)
    {
        var text = address.Trim().TrimEnd('/');
        if (text.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            throw new FormatException("سرور مطب فقط با https کار می‌کند؛ نشانی را با https بنویسید.");
        if (!text.Contains("://", StringComparison.Ordinal)) text = "https://" + text;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps
            || uri.UserInfo.Length > 0 || uri.AbsolutePath != "/" || uri.Query.Length > 0 || uri.Host.Length == 0)
            throw new FormatException("نشانی سرور مطب درست نیست؛ مثلاً 192.168.1.10 یا 192.168.1.10:8100 بنویسید.");
        var port = HasExplicitPort(text) ? uri.Port : DefaultPort;
        return new UriBuilder(Uri.UriSchemeHttps, uri.Host, port).Uri;
    }

    private static bool HasExplicitPort(string url)
    {
        var authority = url[(url.IndexOf("://", StringComparison.Ordinal) + 3)..];
        var end = authority.IndexOfAny(['/', '?', '#']);
        if (end >= 0) authority = authority[..end];
        var colon = authority.LastIndexOf(':');
        return colon >= 0 && colon > authority.LastIndexOf(']'); // "[::1]" has colons that are not a port
    }
}
