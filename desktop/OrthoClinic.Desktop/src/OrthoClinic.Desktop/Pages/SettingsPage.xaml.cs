// The shell's settings on this PC (decisions/0371): start with Windows, and «تغییر سرور», which forgets the saved
// server and its pin after a confirmation (the next server is pinned from scratch).
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Services;

namespace OrthoClinic.Desktop.Pages;

/// <summary>«تنظیمات این رایانه».</summary>
public sealed partial class SettingsPage : Page
{
    private bool _loading;

    /// <summary>Builds the page.</summary>
    public SettingsPage() => InitializeComponent();

    /// <summary>Reads the current choices.</summary>
    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        _loading = true;
        StartWithWindows.IsOn = WindowsIntegration.StartsWithWindows;
        _loading = false;
        Server.Text = Shell.Settings is { } settings
            ? $"{(settings.Role == ShellRole.Server ? "همین رایانه" : new Uri(settings.Url).Authority)}\nاثر انگشت گواهی: {CaFingerprint.ShortCode(settings.Fp)}…"
            : "هنوز انتخاب نشده است.";
    }

    private void OnStartWithWindowsToggled(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        try
        {
            WindowsIntegration.StartsWithWindows = StartWithWindows.IsOn;
            Error.Text = "";
        }
        catch (Exception error) when (error is UnauthorizedAccessException or System.Security.SecurityException or IOException)
        {
            Error.Text = "این تنظیم ذخیره نشد؛ ممکن است سیاست‌های ویندوز این رایانه آن را بسته باشد.";
        }
    }

    private async void OnChangeServer(object sender, RoutedEventArgs e)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            FlowDirection = FlowDirection.RightToLeft,
            Title = "تغییر سرور مطب",
            Content = "این رایانه سرور فعلی را فراموش می‌کند و باید دوباره به سرور مطب وصل شود. اطلاعات مطب روی سرور می‌ماند.",
            PrimaryButtonText = "فراموش کن",
            CloseButtonText = "انصراف",
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary) Shell.Forget();
    }
}
