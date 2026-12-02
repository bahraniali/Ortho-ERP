// The main window. Rules: closing it hides it to the tray (the shell keeps polling and notifying) unless «خروج»
// was chosen; the menu is hidden until the PC is set up, so the first-run screen is the only way forward; the
// status bar shows the worst problem of the last poll and closes by itself when it is gone.
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Pages;
using OrthoClinic.Desktop.Services;
using Windows.System;

namespace OrthoClinic.Desktop;

/// <summary>The shell's window.</summary>
public sealed partial class MainWindow : Window
{
    private bool _toldAboutTray;

    /// <summary>Makes the window (maximised, with the clinic icon); it is shown by <see cref="Shell.ShowWindow"/>.</summary>
    public MainWindow()
    {
        InitializeComponent();
        Title = Shell.ProductName;
        AppWindow.SetIcon(Shell.IconFile);
        if (AppWindow.Presenter is OverlappedPresenter presenter) presenter.Maximize();
        AppWindow.Closing += OnClosing;
        Pages.Navigated += (_, _) => Menu.Visibility = Shell.Settings is null ? Visibility.Collapsed : Visibility.Visible;
    }

    /// <summary>The page shown now, or null before the first navigation.</summary>
    internal Page? CurrentPage => Pages.Content as Page;

    /// <summary>Shows <paramref name="page"/> with an optional parameter, unless it is already shown with none.</summary>
    internal void Navigate(Type page, object? parameter = null)
    {
        if (parameter is null && CurrentPage?.GetType() == page) return;
        Pages.Navigate(page, parameter);
    }

    /// <summary>Shows the report's summary in the status bar when something is wrong.</summary>
    internal void ShowReport(StatusReport report)
    {
        Alert.IsOpen = report.Overall >= StatusLevel.Warning;
        Alert.Severity = report.Overall == StatusLevel.Error ? InfoBarSeverity.Error : InfoBarSeverity.Warning;
        Alert.Message = report.Summary;
    }

    private void OnClosing(AppWindow sender, AppWindowClosingEventArgs args)
    {
        if (Shell.Exiting) return;
        args.Cancel = true;
        sender.Hide();
        if (_toldAboutTray) return;
        _toldAboutTray = true;
        Notifier.Show(Shell.ProductName, "برنامه کنار ساعت ویندوز باز می‌ماند تا هشدارهای سرور را بگوید. برای بستن کامل، از منوی «مطب» گزینهٔ «خروج» را بزنید.");
    }

    private void OnHome(object sender, RoutedEventArgs e)
    {
        Navigate(typeof(BrowserPage));
        (CurrentPage as BrowserPage)?.GoHome();
    }

    private void OnReload(object sender, RoutedEventArgs e) => (CurrentPage as BrowserPage)?.Reload();

    private void OnOpenInBrowser(object sender, RoutedEventArgs e)
    {
        if (Shell.Settings is { } settings) _ = Launcher.LaunchUriAsync(new Uri(settings.Url));
    }

    private void OnStatus(object sender, RoutedEventArgs e) => Shell.ShowStatus();

    private void OnSettings(object sender, RoutedEventArgs e) => Navigate(typeof(SettingsPage));

    private void OnExit(object sender, RoutedEventArgs e) => Shell.Exit();
}
