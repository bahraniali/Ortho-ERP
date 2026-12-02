// The shell's per-user settings file %LOCALAPPDATA%\OrthoClinic\shell.json (contract 13.5) and the pinned CA
// certificate kept beside it.
// Rules: exactly the contract's keys {"role","url","fp","server_id"}; written atomically (temp file + rename) so a
// crash never leaves half a file; a file that cannot be read counts as "not set up" and sends the person to the
// first-run screen. ca.crt is only a cache of the CA certificate: it is used only while its fingerprint is `fp`.
// Must never: hold passwords, session cookies or anything about patients.
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace OrthoClinic.Desktop.Core;

/// <summary>What this PC is in the clinic; written "server" / "client".</summary>
public enum ShellRole
{
    /// <summary>The clinic server runs on this PC (services OrthoClinicDB and OrthoClinicServer).</summary>
    Server,
    /// <summary>A PC that opens the clinic server over the LAN.</summary>
    Client,
}

/// <summary>The saved choice of the first-run screen.</summary>
public sealed record ShellSettings
{
    /// <summary>Server or client PC.</summary>
    [JsonPropertyName("role")] public required ShellRole Role { get; init; }

    /// <summary>The clinic server's base URL (https://host:port/).</summary>
    [JsonPropertyName("url")] public required string Url { get; init; }

    /// <summary>The pinned CA fingerprint, 64 lowercase hex.</summary>
    [JsonPropertyName("fp")] public required string Fp { get; init; }

    /// <summary>The server's id when known (mDNS, link or status), to notice a different server at the same address.</summary>
    [JsonPropertyName("server_id")] public string? ServerId { get; init; }
}

/// <summary>Reads and writes shell.json and the pinned CA certificate in one folder.</summary>
/// <param name="folder">%LOCALAPPDATA%\OrthoClinic on Windows; a temporary folder in tests.</param>
public sealed class ShellSettingsStore(string folder)
{
    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false) },
    };

    /// <summary>The folder for the current Windows user.</summary>
    public static string DefaultFolder() =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OrthoClinic");

    /// <summary>The settings folder (WebView2's profile lives under it too).</summary>
    public string Folder { get; } = folder;

    private string SettingsFile => Path.Combine(Folder, "shell.json");
    private string CaFile => Path.Combine(Folder, "ca.crt");

    /// <summary>The saved settings, or null when the PC is not set up yet (no file, or a file that does not parse or validate).</summary>
    public ShellSettings? Load()
    {
        try
        {
            var settings = JsonSerializer.Deserialize<ShellSettings>(File.ReadAllText(SettingsFile), Json);
            if (settings is null || !CaFingerprint.IsValid(settings.Fp)) return null;
            // A hand-written or installer-written file may spell the pin «AB:CD:…»; every comparison uses the canonical form.
            return settings with { Url = ConnectAddress.BaseUrl(settings.Url).ToString(), Fp = CaFingerprint.Normalize(settings.Fp) };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or FormatException)
        {
            return null;
        }
    }

    /// <summary>Saves <paramref name="settings"/> and the CA certificate they pin. Throws when the CA is not the pinned one.</summary>
    public void Save(ShellSettings settings, X509Certificate2 ca)
    {
        if (CaFingerprint.Of(ca) != settings.Fp) throw new ArgumentException("the CA certificate is not the pinned one", nameof(ca));
        Directory.CreateDirectory(Folder);
        WriteAtomically(CaFile, ca.ExportCertificatePem());
        WriteAtomically(SettingsFile, JsonSerializer.Serialize(settings, Json));
    }

    /// <summary>The pinned CA certificate, or null when ca.crt is missing or is not the certificate of <paramref name="fp"/>.</summary>
    public X509Certificate2? LoadCa(string fp)
    {
        try
        {
            var ca = X509Certificate2.CreateFromPem(File.ReadAllText(CaFile));
            return CaFingerprint.Of(ca) == fp ? ca : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.Cryptography.CryptographicException)
        {
            return null;
        }
    }

    /// <summary>Forgets the server (the person chose «تغییر سرور»): removes shell.json and ca.crt.</summary>
    public void Clear()
    {
        if (!Directory.Exists(Folder)) return;
        File.Delete(SettingsFile);
        File.Delete(CaFile);
    }

    private static void WriteAtomically(string path, string text)
    {
        var temp = path + ".tmp";
        File.WriteAllText(temp, text);
        File.Move(temp, path, overwrite: true);
    }
}

/// <summary>
/// The address the installer wrote in `launcher.ini` beside the install folder (decisions/0370: `[server]`
/// `url=…`), used only to fill the first-run screen; the person still confirms the server.
/// </summary>
public static class InstallerLauncher
{
    /// <summary>The url line of <paramref name="iniFile"/>, or null when there is none or it cannot be read.</summary>
    public static string? ReadUrl(string iniFile)
    {
        try
        {
            var line = File.ReadLines(iniFile).Select(l => l.Trim()).FirstOrDefault(l => l.StartsWith("url=", StringComparison.Ordinal));
            var url = line?[4..].Trim();
            return string.IsNullOrEmpty(url) ? null : url;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
