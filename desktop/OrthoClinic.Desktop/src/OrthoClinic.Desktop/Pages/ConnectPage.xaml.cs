// Connects a client PC to its clinic server (decisions/0371, contract 13.2). Rules: a QR picture the person picks
// here is pinned by the fingerprint it carries; a server found on the LAN, an orthoclinic:// link from outside and a
// typed address only after the person confirms the CA's short code against «سرور مطب» (mDNS and links can be forged
// by anyone on the LAN or any web page); discovery runs only while this page is open.
using System.Collections.ObjectModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Navigation;
using OrthoClinic.Desktop.Core;
using OrthoClinic.Desktop.Services;

namespace OrthoClinic.Desktop.Pages;

/// <summary>«اتصال به سرور مطب».</summary>
public sealed partial class ConnectPage : Page
{
    private readonly ObservableCollection<ConnectTarget> _found = [];
    private LanDiscovery? _discovery;
    private ShellRole _role = ShellRole.Client;

    /// <summary>Builds the page and fills the address the installer was given.</summary>
    public ConnectPage()
    {
        InitializeComponent();
        Found.ItemsSource = _found;
        Address.Text = Shell.InstallerAddress() ?? "";
        Loaded += (_, _) => StartDiscovery();
        Unloaded += (_, _) => StopDiscovery();
    }

    /// <summary>A <see cref="ConnectRequest"/> parameter connects at once or shows its error.</summary>
    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        BackButton.Visibility = Frame.CanGoBack ? Visibility.Visible : Visibility.Collapsed;
        if (e.Parameter is not ConnectRequest request) return;
        _role = request.Role;
        if (request.Error is { } error) Error.Text = error;
        if (request.Target is { } target) await ConnectAsync(target, request.AskPerson);
    }

    private void StartDiscovery()
    {
        _discovery = new LanDiscovery();
        _discovery.Changed += targets => DispatcherQueue.TryEnqueue(() => ShowFound(targets));
        try
        {
            _discovery.Start();
        }
        catch (Exception)
        {
            Searching.IsActive = false; // no DNS-SD on this PC (policy or service off): typed address and QR still work
        }
    }

    private void StopDiscovery()
    {
        _discovery?.Dispose();
        _discovery = null;
    }

    private void ShowFound(IReadOnlyList<ConnectTarget> targets)
    {
        _found.Clear();
        foreach (var target in targets) _found.Add(target);
        NoneFound.Visibility = targets.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private async void OnFoundClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is ConnectTarget target) await ConnectAsync(target, askPerson: true);
    }

    private async void OnConnectTyped(object sender, RoutedEventArgs e) => await ConnectTypedAsync();

    private async void OnAddressKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key != Windows.System.VirtualKey.Enter) return;
        e.Handled = true;
        await ConnectTypedAsync();
    }

    private async Task ConnectTypedAsync()
    {
        try
        {
            await ConnectAsync(ConnectAddress.Parse(Address.Text), askPerson: true);
        }
        catch (FormatException error)
        {
            Error.Text = error.Message;
        }
    }

    private async void OnQr(object sender, RoutedEventArgs e)
    {
        var file = await QrPicture.PickAsync(Shell.Window);
        if (file is null) return;
        SetBusy(true);
        var text = await QrPicture.ReadAsync(file);
        SetBusy(false);
        if (text is null)
        {
            Error.Text = "در این تصویر QR خوانا پیدا نشد؛ تصویر روشن‌تر و نزدیک‌تری بدهید.";
            return;
        }
        try
        {
            await ConnectAsync(ConnectAddress.ParseLink(text), askPerson: false);
        }
        catch (FormatException error)
        {
            Error.Text = error.Message;
        }
    }

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (Frame.CanGoBack) Frame.GoBack();
    }

    private async Task ConnectAsync(ConnectTarget target, bool askPerson)
    {
        SetBusy(true);
        var result = await Shell.ConnectAsync(target, _role, askPerson, ConfirmShortCodeAsync);
        SetBusy(false);
        Error.Text = result.Error ?? "";
    }

    /// <summary>Asks the person to compare the CA's short code with the one «سرور مطب» shows on the server.</summary>
    private async Task<bool> ConfirmShortCodeAsync(string shortCode)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            FlowDirection = FlowDirection.RightToLeft,
            Title = "تأیید سرور مطب",
            Content = new TextBlock
            {
                TextWrapping = TextWrapping.Wrap,
                Text = $"روی رایانهٔ سرور، «تنظیمات ← سرور مطب» را باز کنید. اگر اثر انگشت گواهی آنجا با {shortCode} شروع می‌شود، «یکسان است» را بزنید؛ وگرنه این سرور، سرور مطب شما نیست.",
            },
            PrimaryButtonText = "یکسان است",
            CloseButtonText = "یکسان نیست",
            DefaultButton = ContentDialogButton.Close,
        };
        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }

    private void SetBusy(bool busy)
    {
        Busy.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        ConnectButton.IsEnabled = QrButton.IsEnabled = Found.IsEnabled = !busy;
        if (busy) Error.Text = "";
    }
}
