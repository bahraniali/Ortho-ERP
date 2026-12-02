// What every WebView2 of the shell obeys (the main page and its pop-ups): one browser profile in the user's
// settings folder; the clinic server's certificate only when it chains to the pinned CA; pages of the clinic
// server stay inside the shell, anything else opens in the PC's browser (payment gates, Ortho.ir, help links);
// pop-ups of the clinic (print views, documents in a new tab) open in a shell window with the same rules.
// Must never: allow a certificate error for another host, or show another site inside the shell.
// A certificate that Windows already trusts raises no error, so the pin is checked only on errors: on a PC where
// the installer's trust-server.ps1 imported the clinic CA into Windows' root store, Windows' trust stands in for
// it (that import itself checked the fingerprint, decisions/0370).
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;
using Windows.System;

namespace OrthoClinic.Desktop.Services;

/// <summary>Sets up WebView2 instances the shell's way.</summary>
internal static class WebViewGuard
{
    private static Task<CoreWebView2Environment>? _environment;

    /// <summary>
    /// The shared browser environment (profile in %LOCALAPPDATA%\OrthoClinic\WebView2: the install folder is not
    /// writable for the user). Throws when the WebView2 Runtime is missing; a later call tries again (it may have
    /// been installed meanwhile).
    /// </summary>
    public static async Task<CoreWebView2Environment> EnvironmentAsync()
    {
        try
        {
            return await (_environment ??= CoreWebView2Environment.CreateWithOptionsAsync(null, Path.Combine(Shell.Store.Folder, "WebView2"),
                new CoreWebView2EnvironmentOptions { Language = "fa-IR" }).AsTask());
        }
        catch (Exception)
        {
            _environment = null;
            throw;
        }
    }

    /// <summary>Applies the shell's rules to <paramref name="core"/>.</summary>
    public static void Attach(CoreWebView2 core)
    {
#if !DEBUG
        core.Settings.AreDevToolsEnabled = false;
#endif
        core.Settings.IsStatusBarEnabled = false;
        core.ServerCertificateErrorDetected += (_, e) =>
            e.Action = Shell.IsPinnedServerCertificate(new Uri(e.RequestUri), e.ServerCertificate)
                ? CoreWebView2ServerCertificateErrorAction.AlwaysAllow
                : CoreWebView2ServerCertificateErrorAction.Cancel;
        core.NavigationStarting += (_, e) =>
        {
            if (StaysInside(e.Uri)) return;
            e.Cancel = true;
            OpenOutside(e.Uri);
        };
        core.NewWindowRequested += OnNewWindowRequested;
    }

    private static async void OnNewWindowRequested(CoreWebView2 sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!StaysInside(e.Uri))
        {
            e.Handled = true;
            OpenOutside(e.Uri);
            return;
        }
        var deferral = e.GetDeferral();
        try
        {
            var popup = new PopupWindow();
            popup.Activate();
            e.NewWindow = await popup.InitializeAsync(sender.Environment);
            e.Handled = true;
        }
        finally
        {
            deferral.Complete();
        }
    }

    /// <summary>The clinic server's pages, and the browser's own about:, blob: and data: documents (prints, downloads).</summary>
    private static bool StaysInside(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var parsed)
        && (parsed.Scheme is "about" or "blob" or "data" || Shell.IsClinicServer(parsed));

    private static void OpenOutside(string uri)
    {
        if (Uri.TryCreate(uri, UriKind.Absolute, out var parsed) && parsed.Scheme is "https" or "http" or "mailto" or "tel")
            _ = Launcher.LaunchUriAsync(parsed);
    }

    /// <summary>A window for one pop-up of the clinic's pages.</summary>
    private sealed class PopupWindow : Window
    {
        private readonly WebView2 _web = new();

        public PopupWindow()
        {
            Title = Shell.ProductName;
            Content = new Grid { FlowDirection = FlowDirection.RightToLeft, Children = { _web } };
            AppWindow.SetIcon(Shell.IconFile);
        }

        public async Task<CoreWebView2> InitializeAsync(CoreWebView2Environment environment)
        {
            await _web.EnsureCoreWebView2Async(environment);
            var core = _web.CoreWebView2;
            Attach(core);
            core.WindowCloseRequested += (_, _) => Close();
            core.DocumentTitleChanged += (_, _) => Title = core.DocumentTitle;
            return core;
        }
    }
}
