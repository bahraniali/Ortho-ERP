// Reads one DNS-SD answer for `_ortho-clinic._tcp` (contract 13.2) into a connect target.
// Rules: only TXT version v=1 with a valid fingerprint is offered; an IPv4 address is preferred (the server
// certificate lists every current IPv4, and Windows resolves `.local` names unreliably on some networks).
// mDNS is unauthenticated: anyone on the LAN can announce a server with any name and fingerprint, so a found server
// is pinned only after the person also confirms its CA's short code (as the installer's trust-server.ps1 does for a
// typed address); the fingerprint it carries must match too. The pin then holds for every later visit.
using System.Net;
using System.Net.Sockets;

namespace OrthoClinic.Desktop.Core;

/// <summary>Builds targets from what the Windows DNS-SD watcher reports.</summary>
public static class DiscoveredServer
{
    /// <summary>The DNS-SD service type the clinic server announces.</summary>
    public const string ServiceType = "_ortho-clinic._tcp";

    /// <summary>
    /// A target from one service instance, or null when it is not a clinic server this shell understands
    /// (other TXT version, no fingerprint, no usable address).
    /// </summary>
    /// <param name="instanceName">The DNS-SD instance name (the clinic's name).</param>
    /// <param name="addresses">The instance's addresses as text.</param>
    /// <param name="port">The SRV port.</param>
    /// <param name="txt">TXT entries as `key=value`.</param>
    public static ConnectTarget? FromDnsSd(string instanceName, IEnumerable<string> addresses, int port, IEnumerable<string> txt)
    {
        var values = txt.Select(entry => entry.Split('=', 2)).Where(kv => kv.Length == 2)
            .GroupBy(kv => kv[0].Trim().ToLowerInvariant()).ToDictionary(g => g.Key, g => g.First()[1].Trim());
        if (values.GetValueOrDefault("v") != "1" || !CaFingerprint.IsValid(values.GetValueOrDefault("fp"))) return null;
        var address = PreferredAddress(addresses);
        if (address is null || port is <= 0 or > 65535) return null;
        var host = address.AddressFamily == AddressFamily.InterNetworkV6 ? $"[{address}]" : address.ToString();
        var url = new UriBuilder(Uri.UriSchemeHttps, host, port).Uri;
        var name = string.IsNullOrWhiteSpace(instanceName) ? url.Authority : instanceName.Trim();
        return new ConnectTarget(url, CaFingerprint.Normalize(values["fp"]), values.GetValueOrDefault("id"), name);
    }

    private static IPAddress? PreferredAddress(IEnumerable<string> addresses)
    {
        var parsed = addresses.Select(a => IPAddress.TryParse(a, out var ip) ? ip : null).OfType<IPAddress>()
            .Where(ip => !IPAddress.IsLoopback(ip) && !ip.IsIPv6LinkLocal).ToList();
        return parsed.FirstOrDefault(ip => ip.AddressFamily == AddressFamily.InterNetwork) ?? parsed.FirstOrDefault();
    }
}
