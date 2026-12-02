// Windows notifications for the status changes the monitor finds (server down, backup late, sync failing).
// Rules: best effort; an unpackaged app registers at start and unregisters at exit (Windows App SDK
// AppNotificationManager), and a PC where that fails (policy, an old Windows build) just shows no notifications;
// the status page and the tray tooltip still say everything. Texts hold no patient data.
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;

namespace OrthoClinic.Desktop.Services;

/// <summary>Shows the shell's notifications.</summary>
internal static class Notifier
{
    private static bool _ready;

    /// <summary>Registers for notifications; <paramref name="onClick"/> runs (on a background thread) when one is clicked.</summary>
    public static void Start(Action onClick)
    {
        try
        {
            AppNotificationManager.Default.NotificationInvoked += (_, _) => onClick();
            AppNotificationManager.Default.Register();
            _ready = true;
        }
        catch (Exception)
        {
            _ready = false; // no notifications on this PC; nothing else depends on them
        }
    }

    /// <summary>Shows one notification; never throws.</summary>
    public static void Show(string title, string text)
    {
        if (!_ready) return;
        try
        {
            AppNotificationManager.Default.Show(new AppNotificationBuilder().AddText(title).AddText(text).BuildNotification());
        }
        catch (Exception)
        {
            // best effort, see the header
        }
    }

    /// <summary>Unregisters (at exit).</summary>
    public static void Stop()
    {
        if (!_ready) return;
        try
        {
            AppNotificationManager.Default.Unregister();
        }
        catch (Exception)
        {
            // the process is ending
        }
    }
}
