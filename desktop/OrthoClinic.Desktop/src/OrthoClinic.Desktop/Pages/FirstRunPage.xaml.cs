// The first-run choice (decisions/0371): the server PC pins its own local server; a client PC goes on to the
// connect screen. Shown again after «تغییر سرور».
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OrthoClinic.Desktop.Services;

namespace OrthoClinic.Desktop.Pages;

/// <summary>«راه‌اندازی ارتو کلینیک روی این رایانه».</summary>
public sealed partial class FirstRunPage : Page
{
    /// <summary>Builds the page.</summary>
    public FirstRunPage() => InitializeComponent();

    private async void OnServer(object sender, RoutedEventArgs e)
    {
        SetBusy(true);
        var result = await Shell.ConnectAsServerAsync();
        SetBusy(false);
        Error.Text = result.Error ?? "";
    }

    private void OnClient(object sender, RoutedEventArgs e) => Frame.Navigate(typeof(ConnectPage));

    private void SetBusy(bool busy)
    {
        Busy.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        ServerButton.IsEnabled = ClientButton.IsEnabled = !busy;
        if (busy) Error.Text = "";
    }
}
