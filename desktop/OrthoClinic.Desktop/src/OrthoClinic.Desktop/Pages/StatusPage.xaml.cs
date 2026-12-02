// Shows the monitor's last report (contract 4.5 through StatusReport) and the facts a support call needs: server
// address, version, mode, server id and the pinned fingerprint. Read-only: nothing here changes the server.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Services;

namespace OrthoClinic.Desktop.Pages;

/// <summary>«وضعیت سرور».</summary>
public sealed partial class StatusPage : Page
{
    /// <summary>Builds the page.</summary>
    public StatusPage() => InitializeComponent();

    /// <summary>Shows the last report and follows the next ones while open.</summary>
    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        Shell.Monitor.Updated += Render;
        if (Shell.Monitor.Latest is { } report) Render(report);
        else _ = Shell.Monitor.PollAsync();
    }

    /// <summary>Stops following the reports.</summary>
    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        Shell.Monitor.Updated -= Render;
        base.OnNavigatedFrom(e);
    }

    private void Render(StatusReport report)
    {
        Summary.Text = report.Summary;
        Summary.Foreground = Brush(report.Overall);
        Lines.Children.Clear();
        foreach (var line in report.Lines) Lines.Children.Add(Row(line.Title, line.Text, Brush(line.Level)));
        Facts.Children.Clear();
        var muted = (Brush)Application.Current.Resources["ClinicMutedBrush"];
        if (Shell.Settings is { } settings)
        {
            Facts.Children.Add(Row("نشانی سرور", new Uri(settings.Url).Authority, muted, leftToRight: true));
            Facts.Children.Add(Row("اثر انگشت گواهی", CaFingerprint.Grouped(settings.Fp), muted, leftToRight: true));
            Facts.Children.Add(Row("این رایانه", settings.Role == ShellRole.Server ? "سرور مطب" : "وصل به سرور مطب", muted));
        }
        if (Shell.Monitor.LatestStatus is { } status)
        {
            Facts.Children.Add(Row("نسخه", Persian.Digits(status.Version), muted));
            Facts.Children.Add(Row("حالت", StatusReport.ModeName(status.Mode), muted));
            Facts.Children.Add(Row("شناسهٔ سرور", status.ServerId, muted, leftToRight: true));
        }
        Checked.Text = $"آخرین بررسی: {Persian.DateTime(DateTimeOffset.Now)}";
    }

    private static Grid Row(string title, string text, Brush dot, bool leftToRight = false)
    {
        var grid = new Grid { ColumnSpacing = 12 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(220) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var marker = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 10, Height = 10, Fill = dot, VerticalAlignment = VerticalAlignment.Center };
        var name = new TextBlock { Text = title, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap };
        var value = new TextBlock
        {
            Text = text,
            TextWrapping = TextWrapping.Wrap,
            IsTextSelectionEnabled = true,
            FlowDirection = leftToRight ? FlowDirection.LeftToRight : FlowDirection.RightToLeft,
            HorizontalAlignment = leftToRight ? HorizontalAlignment.Right : HorizontalAlignment.Stretch,
        };
        Grid.SetColumn(name, 1);
        Grid.SetColumn(value, 2);
        grid.Children.Add(marker);
        grid.Children.Add(name);
        grid.Children.Add(value);
        return grid;
    }

    private static Brush Brush(StatusLevel level) => (Brush)Application.Current.Resources[level switch
    {
        StatusLevel.Ok => "ClinicPrimaryBrush",
        StatusLevel.Warning => "ClinicWarningBrush",
        StatusLevel.Error => "ClinicErrorBrush",
        _ => "ClinicMutedBrush",
    }];

    private async void OnRefresh(object sender, RoutedEventArgs e) => await Shell.Monitor.PollAsync();

    private void OnBack(object sender, RoutedEventArgs e) => Shell.Window.Navigate(typeof(BrowserPage));
}
