// End to end over real TLS: a Kestrel server with a certificate from a private CA, like the clinic server's.
using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace OrthoClinic.Desktop.Core.Tests;

public sealed class ServerClientTests : IAsyncLifetime
{
    private readonly System.Security.Cryptography.X509Certificates.X509Certificate2 _ca = TestCertificates.Ca();
    private WebApplication? _app;
    private Uri _url = new("https://127.0.0.1/");

    public async Task InitializeAsync()
    {
        var server = TestCertificates.Server(_ca);
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(k => k.Listen(IPAddress.Loopback, 0, o => o.UseHttps(server)));
        _app = builder.Build();
        _app.MapGet("/api/desktop/v1/ca.crt", () => Results.Text(_ca.ExportCertificatePem(), "application/x-pem-file"));
        _app.MapGet("/api/desktop/v1/status", () => Results.Text(
            "{\"product\":\"ortho-clinic\",\"version\":\"0.11.2\",\"edition\":\"desktop\",\"mode\":\"standalone\",\"database\":{\"state\":\"bad\"},\"new_field\":1}",
            "application/json", statusCode: 503));
        await _app.StartAsync();
        var address = _app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        _url = new Uri(address.Replace("[::]", "127.0.0.1") + "/");
    }

    public async Task DisposeAsync()
    {
        if (_app is not null) await _app.DisposeAsync();
    }

    [Fact]
    public async Task Fetches_the_ca_then_reads_the_status_over_the_pinned_connection()
    {
        var ca = await ServerClient.FetchCaAsync(_url);
        Assert.Equal(CaFingerprint.Of(_ca), CaFingerprint.Of(ca));

        using var http = new HttpClient(ServerClient.PinnedHandler(ca, CaFingerprint.Of(ca)));
        var status = await ServerClient.GetStatusAsync(http, _url);
        Assert.NotNull(status);
        Assert.Equal("bad", status.Database.State); // a 503 still carries the status, and unknown fields are ignored
    }

    [Fact]
    public async Task Another_pinned_ca_gets_no_status()
    {
        using var other = TestCertificates.Ca();
        using var http = new HttpClient(ServerClient.PinnedHandler(other, CaFingerprint.Of(other)));
        Assert.Null(await ServerClient.GetStatusAsync(http, _url));
    }

    [Fact]
    public async Task An_unreachable_server_gets_no_status()
    {
        using var http = new HttpClient(ServerClient.PinnedHandler(_ca, CaFingerprint.Of(_ca)));
        Assert.Null(await ServerClient.GetStatusAsync(http, new Uri("https://127.0.0.1:1/")));
    }
}
