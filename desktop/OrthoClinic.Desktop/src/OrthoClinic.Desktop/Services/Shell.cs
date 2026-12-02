// The shell's state and its few verbs: start, connect to a clinic server, show, forget, exit.
// Rules (decisions/0371, contract 13.5): the window shows only the clinic server saved in shell.json; that server's
// TLS certificate must chain to the pinned CA (CertificatePin) for the web pages and for the status calls alike; a
// server is pinned only after a person confirms the CA's short code, except a QR picture picked in the shell (its
// fingerprint vouches) and the saved server (its pin is already this PC's); a fingerprint that came with the target
// must match as well; the server PC trusts the CA its own localhost serves.
// Must never: show a page from another server inside the window, store anything but shell.json and ca.crt, or
// need administrator rights.
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.Web.WebView2.Core;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Pages;

namespace OrthoClinic.Desktop.Services;

/// <summary>The result of a connect attempt: connected, cancelled by the person (no error), or an error to show.</summary>
internal sealed record ConnectResult(bool Connected, string? Error)
{
    public static readonly ConnectResult Done = new(true, null);
    public static readonly ConnectResult Cancelled = new(false, null);
    public static ConnectResult Failed(string error) => new(false, error);
}

/// <summary>
/// What the connect screen should do when it opens: connect to <paramref name="Target"/> at once (a link, or the
/// saved server whose ca.crt was lost), or show <paramref name="Error"/> (a link that did not parse).
/// <paramref name="AskPerson"/>: the person must also confirm the CA's short code. True for an orthoclinic:// link,
/// because any web page can open one and it would otherwise replace the pinned server without a word; false only
/// for the saved server, whose pin is already this PC's.
/// </summary>
internal sealed record ConnectRequest(ConnectTarget? Target, string? Error = null, ShellRole Role = ShellRole.Client, bool AskPerson = true);

/// <summary>The one shell of this process.</summary>
internal static class Shell
{
    /// <summary>The product's name in the window title, tray and notifications.</summary>
    public const string ProductName = "ارتو کلینیک";

    /// <summary>The clinic server on its own PC (contract 13.1: PORT=8100, certificate SAN includes localhost).</summary>
    private static readonly Uri LocalServer = new("https://localhost:8100/");

    private static TrayIcon? _tray;

    /// <summary>shell.json and ca.crt of this Windows user.</summary>
    public static ShellSettingsStore Store { get; } = new(ShellSettingsStore.DefaultFolder());

    /// <summary>The saved server, or null before the first-run screen is done.</summary>
    public static ShellSettings? Settings { get; private set; }

    /// <summary>The pinned CA certificate of <see cref="Settings"/>.</summary>
    public static X509Certificate2? Ca { get; private set; }

    /// <summary>A pinned HTTP client for the status calls, or null while not set up.</summary>
    public static HttpClient? Http { get; private set; }

    /// <summary>The UI thread's queue (for events raised on other threads).</summary>
    public static DispatcherQueue? Dispatcher { get; private set; }

    /// <summary>The main window, made at start and hidden (not closed) when the person closes it.</summary>
    public static MainWindow Window { get; private set; } = null!;

    /// <summary>Polls the server's status and raises notifications.</summary>
    public static StatusMonitor Monitor { get; } = new();

    /// <summary>True once «خروج» was chosen: closing the window then really ends the process.</summary>
    public static bool Exiting { get; private set; }

    /// <summary>The icon beside the exe, for the window, popups and the tray.</summary>
    public static string IconFile => Path.Combine(AppContext.BaseDirectory, "Assets", "app.ico");

    /// <summary>
    /// First start: makes the window, tray icon and notifications, loads shell.json and opens the first-run screen,
    /// the connect screen (an orthoclinic:// link on the command line) or the clinic's pages. `--tray` (the start
    /// with Windows) keeps the window hidden when the PC is already set up. Side effects: registers the
    /// orthoclinic:// link for this user.
    /// </summary>
    public static void Start(IReadOnlyList<string> args)
    {
        Dispatcher = DispatcherQueue.GetForCurrentThread();
        Window = new MainWindow();
        Notifier.Start(() => Dispatcher.TryEnqueue(ShowStatus));
        _tray = new TrayIcon(ShowWindow, ShowStatus, Exit);
        Monitor.Updated += report =>
        {
            _tray.Show(report);
            Window.ShowReport(report);
        };
        WindowsIntegration.RegisterLinkScheme();
        LoadSettings();
        if (!OpenLink(args)) OpenStartPage();
        if (!(args.Contains("--tray") && Settings is not null)) ShowWindow();
        Monitor.Start();
    }

    /// <summary>A later start redirected from another process: shows the window and opens a link if it carries one.</summary>
    public static void HandleStart(IReadOnlyList<string> args)
    {
        ShowWindow();
        OpenLink(args);
    }

    /// <summary>The address the installer wrote in launcher.ini (exe is in &lt;INSTDIR&gt;\shell\), to prefill the connect screen.</summary>
    public static string? InstallerAddress() =>
        InstallerLauncher.ReadUrl(Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "launcher.ini")));

    /// <summary>
    /// Makes this PC the server PC: requires the OrthoClinicServer service, then pins the CA that the local server
    /// serves (trusted without asking: nothing outside this PC answers on localhost).
    /// </summary>
    public static async Task<ConnectResult> ConnectAsServerAsync()
    {
        var installed = await Task.Run(() => WindowsServices.Query("OrthoClinicServer"));
        if (installed == ServiceState.Missing)
            return ConnectResult.Failed("سرور مطب روی این رایانه نصب نشده است. برنامهٔ نصب ارتو کلینیک را اجرا کنید و «سرور مطب» را انتخاب کنید، یا «این رایانه به سرور مطب وصل می‌شود» را بزنید.");
        var target = new ConnectTarget(LocalServer, null, null, LocalServer.Authority);
        return await ConnectAsync(target, ShellRole.Server, askPerson: false, _ => Task.FromResult(true));
    }

    /// <summary>
    /// Connects to <paramref name="target"/>: fetches its CA, checks it against the target's fingerprint when it has
    /// one, and asks <paramref name="confirmShortCode"/> (the person compares the code with «سرور مطب») when it has
    /// none or <paramref name="askPerson"/> is set (the fingerprint came from mDNS or an outside link, which anyone
    /// on the LAN or any web page can forge), reads the status over
    /// the pinned connection, then saves shell.json + ca.crt and opens the clinic's pages. Side effects: on the
    /// very first connect of this Windows user (no settings folder yet), turns on «اجرا با روشن شدن ویندوز»; a
    /// later «تغییر سرور» leaves that choice as the person set it.
    /// </summary>
    public static async Task<ConnectResult> ConnectAsync(ConnectTarget target, ShellRole role, bool askPerson, Func<string, Task<bool>> confirmShortCode)
    {
        X509Certificate2 ca;
        try
        {
            ca = await ServerClient.FetchCaAsync(target.Url);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or CryptographicException)
        {
            return ConnectResult.Failed($"سرور مطب در نشانی {target.Url.Authority} پاسخ نداد. روشن بودن سرور و شبکه را بررسی کنید.");
        }
        var fingerprint = CaFingerprint.Of(ca);
        if (target.Fingerprint is { } pin && pin != fingerprint)
            return ConnectResult.Failed("گواهی این سرور با پیوند اتصال یکی نیست؛ اتصال انجام نشد. پیوند یا QR را دوباره از صفحهٔ «سرور مطب» بگیرید.");
        if ((target.Fingerprint is null || askPerson) && !await confirmShortCode(CaFingerprint.ShortCode(fingerprint)))
            return ConnectResult.Cancelled;

        var http = new HttpClient(ServerClient.PinnedHandler(ca, fingerprint));
        var status = await ServerClient.GetStatusAsync(http, target.Url);
        var problem = status switch
        {
            null => "پاسخ سرور خوانده نشد؛ نسخهٔ سرور مطب را به‌روز کنید یا دوباره امتحان کنید.",
            { Product: not "ortho-clinic" } => "این نشانی سرور ارتو کلینیک نیست.",
            _ when target.ServerId is { } id && id != status.ServerId => "این نشانی به سرور مطب دیگری می‌رسد؛ پیوند را دوباره از صفحهٔ «سرور مطب» بگیرید.",
            _ when status.Tls.CaFingerprint is { } served && served != fingerprint => "گواهی سرور با گواهی‌ای که سرور اعلام می‌کند یکی نیست؛ اتصال انجام نشد.",
            _ => null,
        };
        if (problem is not null)
        {
            http.Dispose();
            return ConnectResult.Failed(problem);
        }

        var firstConnect = !Directory.Exists(Store.Folder);
        var settings = new ShellSettings { Role = role, Url = target.Url.ToString(), Fp = fingerprint, ServerId = status!.ServerId };
        Store.Save(settings, ca);
        Use(settings, ca, http);
        if (firstConnect) WindowsIntegration.StartsWithWindows = true;
        Window.Navigate(typeof(BrowserPage));
        _ = Monitor.PollAsync();
        return ConnectResult.Done;
    }

    /// <summary>
    /// True when <paramref name="requestUri"/> is the saved server and <paramref name="certificate"/> (from
    /// WebView2's certificate error) chains to the pinned CA. Never throws.
    /// </summary>
    public static bool IsPinnedServerCertificate(Uri requestUri, CoreWebView2Certificate certificate)
    {
        if (Ca is null || Settings is null || !IsClinicServer(requestUri)) return false;
        try
        {
            var leaf = X509Certificate2.CreateFromPem(certificate.ToPemEncoding());
            var presented = certificate.PemEncodedIssuerCertificateChain.Select(pem => X509Certificate2.CreateFromPem(pem)).ToList();
            return CertificatePin.IsTrusted(leaf, presented, Ca, Settings.Fp);
        }
        catch (CryptographicException)
        {
            return false;
        }
    }

    /// <summary>True when <paramref name="uri"/> is on the saved server (same scheme, host and port).</summary>
    public static bool IsClinicServer(Uri uri) =>
        Settings is not null && Uri.Compare(uri, new Uri(Settings.Url), UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;

    /// <summary>Shows and focuses the main window.</summary>
    public static void ShowWindow()
    {
        Window.AppWindow.Show();
        Window.Activate();
    }

    /// <summary>Shows the status page.</summary>
    public static void ShowStatus()
    {
        ShowWindow();
        Window.Navigate(Settings is null ? typeof(FirstRunPage) : typeof(StatusPage));
    }

    /// <summary>«تغییر سرور»: forgets the saved server and its pin and opens the first-run screen.</summary>
    public static void Forget()
    {
        Store.Clear();
        Use(null, null, null);
        Monitor.Reset();
        Window.Navigate(typeof(FirstRunPage));
    }

    /// <summary>«خروج»: removes the tray icon and ends the process.</summary>
    public static void Exit()
    {
        Exiting = true;
        Monitor.Stop();
        _tray?.Dispose();
        Notifier.Stop();
        Application.Current.Exit();
    }

    private static void LoadSettings()
    {
        var settings = Store.Load();
        var ca = settings is null ? null : Store.LoadCa(settings.Fp);
        if (settings is not null && ca is not null) Use(settings, ca, new HttpClient(ServerClient.PinnedHandler(ca, settings.Fp)));
        else if (settings is not null) Window.Navigate(typeof(ConnectPage), new ConnectRequest(Reconnect(settings), Role: settings.Role, AskPerson: false)); // ca.crt was lost: fetch it again under the same pin
    }

    private static void OpenStartPage()
    {
        if (Window.CurrentPage is not null) return;
        Window.Navigate(Settings is null ? typeof(FirstRunPage) : typeof(BrowserPage));
    }

    /// <summary>Opens the connect screen for the first orthoclinic:// argument; false when there is none.</summary>
    private static bool OpenLink(IReadOnlyList<string> args)
    {
        var link = args.FirstOrDefault(a => a.StartsWith(ConnectAddress.LinkScheme + ":", StringComparison.OrdinalIgnoreCase));
        if (link is null) return false;
        try
        {
            Window.Navigate(typeof(ConnectPage), new ConnectRequest(ConnectAddress.ParseLink(link)));
        }
        catch (FormatException e)
        {
            Window.Navigate(typeof(ConnectPage), new ConnectRequest(null, e.Message));
        }
        return true;
    }

    private static ConnectTarget Reconnect(ShellSettings settings) =>
        new(new Uri(settings.Url), settings.Fp, settings.ServerId, new Uri(settings.Url).Authority);

    private static void Use(ShellSettings? settings, X509Certificate2? ca, HttpClient? http)
    {
        Http?.Dispose();
        Settings = settings;
        Ca = ca;
        Http = http;
    }
}
