// Hosts the clinic's web pages (decisions/0371): WebView2 under WebViewGuard's rules, opened at the saved server.
// Rules: kept alive between page switches (NavigationCacheMode Required), so going to «وضعیت سرور» and back does
// not lose a half-filled form; a page that fails to load for a network reason shows the offline notice, and it
// reloads by itself when the status poll sees the server again.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using Microsoft.Web.WebView2.Core;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Services;

namespace OrthoClinic.Desktop.Pages;

/// <summary>The clinic's pages.</summary>
public sealed partial class BrowserPage : Page
{
    private Task? _ready;

    /// <summary>Builds the page and follows the status poll for the offline notice.</summary>
    public BrowserPage()
    {
        InitializeComponent();
        Shell.Monitor.Updated += OnStatusUpdated;
    }

    /// <summary>
    /// Opens the saved server's home page the first time, and again when the page (kept in the cache) still shows
    /// another server's page after «تغییر سرور».
    /// </summary>
    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        await EnsureReadyAsync();
        if (Shell.Settings is { } settings && Web.CoreWebView2 is not null && (Web.Source is null || !Shell.IsClinicServer(Web.Source)))
            Web.CoreWebView2.Navigate(settings.Url);
    }

    /// <summary>Goes to the clinic's home page.</summary>
    internal async void GoHome()
    {
        await EnsureReadyAsync();
        if (Shell.Settings is { } settings && Web.CoreWebView2 is not null) Web.CoreWebView2.Navigate(settings.Url);
    }

    /// <summary>Reloads the current page (F5).</summary>
    internal void Reload()
    {
        Offline.Visibility = Visibility.Collapsed;
        Web.CoreWebView2?.Reload();
    }

    private Task EnsureReadyAsync() => _ready ??= InitializeAsync();

    private async Task InitializeAsync()
    {
        try
        {
            await Web.EnsureCoreWebView2Async(await WebViewGuard.EnvironmentAsync());
        }
        catch (Exception)
        {
            ShowNotice("صفحه‌های مطب باز نشد", "بخش نمایش صفحه‌های ویندوز (Microsoft Edge WebView2 Runtime) روی این رایانه نصب نیست. آن را از سایت مایکروسافت نصب کنید، یا از منوی «مطب» گزینهٔ «باز کردن در مرورگر» را بزنید.");
            return;
        }
        WebViewGuard.Attach(Web.CoreWebView2);
        Web.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
    }

    private void OnNavigationCompleted(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (e.IsSuccess || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
        {
            Offline.Visibility = Visibility.Collapsed;
            return;
        }
        ShowNotice(
            "سرور مطب در دسترس نیست",
            e.WebErrorStatus is CoreWebView2WebErrorStatus.CertificateCommonNameIsIncorrect or CoreWebView2WebErrorStatus.CertificateExpired
                or CoreWebView2WebErrorStatus.CertificateIsInvalid or CoreWebView2WebErrorStatus.CertificateRevoked
                or CoreWebView2WebErrorStatus.ClientCertificateContainsErrors
                ? "گواهی این سرور با سرور مطبی که این رایانه می‌شناسد یکی نیست؛ اتصال برای امنیت اطلاعات بیماران قطع شد. اگر سرور مطب عوض شده، از «تنظیمات» گزینهٔ «تغییر سرور» را بزنید."
                : "روشن بودن رایانهٔ سرور و اتصال شبکه را بررسی کنید. وقتی سرور برگردد، صفحه خودش دوباره باز می‌شود.");
    }

    private void OnStatusUpdated(StatusReport report)
    {
        var serverBack = report.Lines.Any(l => l.Key == "server" && l.Level == StatusLevel.Ok);
        if (serverBack && Offline.Visibility == Visibility.Visible && Web.CoreWebView2 is not null) Reload();
    }

    private void ShowNotice(string title, string text)
    {
        OfflineTitle.Text = title;
        OfflineText.Text = text;
        Offline.Visibility = Visibility.Visible;
    }

    private void OnRetry(object sender, RoutedEventArgs e)
    {
        if (Web.CoreWebView2 is null)
        {
            _ready = null;
            Offline.Visibility = Visibility.Collapsed;
            _ = EnsureReadyAsync();
        }
        else Reload();
    }

    private void OnStatus(object sender, RoutedEventArgs e) => Shell.ShowStatus();
}
