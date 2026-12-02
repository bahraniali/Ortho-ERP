// Entry point: one shell per Windows user. A second start (the desktop shortcut, «اجرا با ویندوز», or a click on an
// orthoclinic:// link) hands its command line to the running shell and exits, so there is never a second tray
// icon or a second WebView2 profile lock. The redirect waits with CoWaitForMultipleObjects, as the Windows App SDK
// sample does, because the main thread is a single-threaded COM apartment that must keep pumping.
using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.Windows.AppLifecycle;

namespace OrthoClinic.Desktop;

/// <summary>Starts the shell or hands the start over to the shell already running.</summary>
public static class Program
{
    private const string InstanceKey = "OrthoClinic.Desktop";

    /// <summary>Runs the shell; returns 0 also when the start was handed to the running shell.</summary>
    [STAThread]
    public static int Main(string[] args)
    {
        WinRT.ComWrappersSupport.InitializeComWrappers();
        var main = AppInstance.FindOrRegisterForKey(InstanceKey);
        if (!main.IsCurrent)
        {
            RedirectTo(main, AppInstance.GetCurrent().GetActivatedEventArgs());
            return 0;
        }
        main.Activated += (_, activation) => App.OnRedirected(activation);
        Application.Start(_ =>
        {
            SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            new App();
        });
        return 0;
    }

    private static void RedirectTo(AppInstance main, AppActivationArguments activation)
    {
        var done = CreateEvent(IntPtr.Zero, true, false, null);
        Task.Run(() =>
        {
            main.RedirectActivationToAsync(activation).AsTask().Wait();
            SetEvent(done);
        });
        _ = CoWaitForMultipleObjects(0, 0xFFFFFFFF, 1, [done], out _);
        CloseHandle(done);
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateEvent(IntPtr attributes, bool manualReset, bool initialState, string? name);

    [DllImport("kernel32.dll")]
    private static extern bool SetEvent(IntPtr handle);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("ole32.dll")]
    private static extern uint CoWaitForMultipleObjects(uint flags, uint timeout, ulong count, IntPtr[] handles, out uint index);
}
