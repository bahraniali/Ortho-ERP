// The icon beside the Windows clock: left click opens the window, the menu opens it, the status page or exits;
// the tooltip carries the status summary. Closing the window only hides it (decisions/0371), so reminders and
// notifications keep coming while the shell is "closed".
using H.NotifyIcon;
using H.NotifyIcon.Core;
using Microsoft.UI.Xaml.Controls;
using OrthoClinic.Desktop.Core;

namespace OrthoClinic.Desktop.Services;

/// <summary>The shell's tray icon.</summary>
internal sealed class TrayIcon : IDisposable
{
    private readonly TaskbarIcon _icon;

    /// <summary>Creates the icon at once (it does not need to be in a window's visual tree).</summary>
    public TrayIcon(Action open, Action status, Action exit)
    {
        var menu = new MenuFlyout();
        menu.Items.Add(new MenuFlyoutItem { Text = "باز کردن ارتو کلینیک", Command = new Command(open) });
        menu.Items.Add(new MenuFlyoutItem { Text = "وضعیت سرور", Command = new Command(status) });
        menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(new MenuFlyoutItem { Text = "خروج", Command = new Command(exit) });
        _icon = new TaskbarIcon
        {
            ToolTipText = Shell.ProductName,
            Icon = new System.Drawing.Icon(Shell.IconFile),
            ContextMenuMode = ContextMenuMode.PopupMenu, // native menu: works while the window is hidden
            ContextFlyout = menu,
            LeftClickCommand = new Command(open),
            NoLeftClickDelay = true,
        };
        _icon.ForceCreate(enablesEfficiencyMode: false);
    }

    /// <summary>Shows the status summary in the tooltip.</summary>
    public void Show(StatusReport report) => _icon.ToolTipText = $"{Shell.ProductName}: {report.Summary}";

    /// <summary>Removes the icon.</summary>
    public void Dispose() => _icon.Dispose();

    private sealed class Command(Action run) : System.Windows.Input.ICommand
    {
        public event EventHandler? CanExecuteChanged { add { } remove { } }
        public bool CanExecute(object? parameter) => true;
        public void Execute(object? parameter) => run();
    }
}
