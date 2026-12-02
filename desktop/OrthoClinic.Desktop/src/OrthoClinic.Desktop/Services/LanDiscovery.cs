// Finds clinic servers on the LAN through Windows' own DNS-SD browser (contract 13.2: `_ortho-clinic._tcp`).
// Rules: Windows' resolver does the multicast (no UDP 5353 socket of our own, so no clash with the server's
// responder or Windows' mDNS); answers are read by DiscoveredServer, which drops anything it does not understand.
// Events arrive on background threads; Changed is raised there too.
using OrthoClinic.Desktop.Core;
using Windows.Devices.Enumeration;

namespace OrthoClinic.Desktop.Services;

/// <summary>Watches the LAN for clinic servers while it lives.</summary>
internal sealed class LanDiscovery : IDisposable
{
    private const string Query =
        "System.Devices.AepService.ProtocolId:={4526e8c1-8aac-4153-9b16-55e86ada0e54} AND " +
        "System.Devices.Dnssd.Domain:=\"local\" AND System.Devices.Dnssd.ServiceName:=\"" + DiscoveredServer.ServiceType + "\"";

    private static readonly string[] Properties =
    [
        "System.Devices.Dnssd.InstanceName",
        "System.Devices.IpAddress",
        "System.Devices.Dnssd.PortNumber",
        "System.Devices.Dnssd.TextAttributes",
    ];

    private readonly DeviceWatcher _watcher = DeviceInformation.CreateWatcher(Query, Properties, DeviceInformationKind.AssociationEndpointService);
    private readonly Dictionary<string, DeviceInformation> _found = [];

    /// <summary>Every server found so far, raised after each change (background thread).</summary>
    public event Action<IReadOnlyList<ConnectTarget>>? Changed;

    /// <summary>Starts browsing.</summary>
    public void Start()
    {
        _watcher.Added += (_, info) => Change(() => _found[info.Id] = info);
        _watcher.Updated += (_, update) => Change(() =>
        {
            if (_found.TryGetValue(update.Id, out var info)) info.Update(update);
        });
        _watcher.Removed += (_, update) => Change(() => _found.Remove(update.Id));
        _watcher.Start();
    }

    /// <summary>Stops browsing.</summary>
    public void Dispose()
    {
        if (_watcher.Status is DeviceWatcherStatus.Started or DeviceWatcherStatus.EnumerationCompleted) _watcher.Stop();
    }

    private void Change(Action edit)
    {
        List<ConnectTarget> targets;
        lock (_found)
        {
            edit();
            targets = _found.Values.Select(ToTarget).OfType<ConnectTarget>().DistinctBy(t => t.Url).ToList();
        }
        Changed?.Invoke(targets);
    }

    private static ConnectTarget? ToTarget(DeviceInformation info)
    {
        var p = info.Properties;
        var name = p.TryGetValue(Properties[0], out var n) && n is string s ? s : info.Name;
        var addresses = p.TryGetValue(Properties[1], out var a) && a is string[] list ? list : [];
        var port = p.TryGetValue(Properties[2], out var pn) && pn is IConvertible number ? number.ToInt32(null) : 0;
        var txt = p.TryGetValue(Properties[3], out var t) && t is string[] entries ? entries : [];
        return DiscoveredServer.FromDnsSd(name, addresses, port, txt);
    }
}
