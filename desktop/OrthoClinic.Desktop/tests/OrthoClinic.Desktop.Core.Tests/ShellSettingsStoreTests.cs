using System.Text.Json;

namespace OrthoClinic.Desktop.Core.Tests;

public sealed class ShellSettingsStoreTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "ortho-shell-test-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_folder)) Directory.Delete(_folder, recursive: true);
    }

    [Fact]
    public void Writes_exactly_the_contract_keys_and_reads_them_back()
    {
        using var ca = TestCertificates.Ca();
        var store = new ShellSettingsStore(_folder);
        var settings = new ShellSettings { Role = ShellRole.Client, Url = "https://192.168.1.10:8100/", Fp = CaFingerprint.Of(ca), ServerId = "9f00" };
        store.Save(settings, ca);

        using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(_folder, "shell.json")));
        Assert.Equal(["role", "url", "fp", "server_id"], json.RootElement.EnumerateObject().Select(p => p.Name));
        Assert.Equal("client", json.RootElement.GetProperty("role").GetString());
        Assert.Equal(settings, store.Load());
        Assert.Equal(settings.Fp, CaFingerprint.Of(store.LoadCa(settings.Fp)!));
    }

    [Fact]
    public void A_missing_or_broken_file_means_not_set_up()
    {
        var store = new ShellSettingsStore(_folder);
        Assert.Null(store.Load());
        Directory.CreateDirectory(_folder);
        File.WriteAllText(Path.Combine(_folder, "shell.json"), "{\"role\":\"server\",\"url\":\"http://x\",\"fp\":\"00\"}");
        Assert.Null(store.Load());
        File.WriteAllText(Path.Combine(_folder, "shell.json"), "{not json");
        Assert.Null(store.Load());
    }

    [Fact]
    public void Reads_a_hand_written_file_in_the_canonical_form()
    {
        using var ca = TestCertificates.Ca();
        var fp = CaFingerprint.Of(ca);
        Directory.CreateDirectory(_folder);
        File.WriteAllText(Path.Combine(_folder, "shell.json"),
            $"{{\"role\":\"client\",\"url\":\"192.168.1.10\",\"fp\":\"{CaFingerprint.Grouped(fp)}\"}}");
        var settings = new ShellSettingsStore(_folder).Load()!;
        Assert.Equal(fp, settings.Fp);
        Assert.Equal("https://192.168.1.10:8100/", settings.Url);
    }

    [Fact]
    public void Never_pins_a_ca_that_is_not_the_fingerprint()
    {
        using var ca = TestCertificates.Ca();
        using var other = TestCertificates.Ca();
        var store = new ShellSettingsStore(_folder);
        var settings = new ShellSettings { Role = ShellRole.Server, Url = "https://localhost:8100/", Fp = CaFingerprint.Of(ca) };
        Assert.Throws<ArgumentException>(() => store.Save(settings, other));
        store.Save(settings, ca);
        Assert.Null(store.LoadCa(CaFingerprint.Of(other)));
        store.Clear();
        Assert.Null(store.Load());
    }

    [Fact]
    public void Reads_the_address_the_installer_left_in_launcher_ini()
    {
        Directory.CreateDirectory(_folder);
        var ini = Path.Combine(_folder, "launcher.ini");
        Assert.Null(InstallerLauncher.ReadUrl(ini));
        File.WriteAllLines(ini, ["[server]", "url=https://192.168.1.10:8100"]);
        Assert.Equal("https://192.168.1.10:8100", InstallerLauncher.ReadUrl(ini));
    }
}
