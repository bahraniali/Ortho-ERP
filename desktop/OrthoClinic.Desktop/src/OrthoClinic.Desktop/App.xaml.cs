// The WinUI application object: starts the shell with this process's command line and passes on the starts that
// other processes redirected here (Program.cs). Holds no state of its own; Services/Shell.cs does.
using Microsoft.UI.Xaml;
using Microsoft.Windows.AppLifecycle;
using OrthoClinic.Desktop.Services;
using Windows.ApplicationModel.Activation;

namespace OrthoClinic.Desktop;

/// <summary>The application; see Shell for what it does.</summary>
public partial class App : Application
{
    /// <summary>Loads App.xaml's resources.</summary>
    public App() => InitializeComponent();

    /// <summary>First start of this process: hands the command line (without the exe) to the shell.</summary>
    protected override void OnLaunched(Microsoft.UI.Xaml.LaunchActivatedEventArgs args) =>
        Shell.Start(Environment.GetCommandLineArgs().Skip(1).ToList());

    /// <summary>
    /// A later start redirected by Program.cs (called on a background thread): its command line is passed to the
    /// shell on the UI thread. A start from a notification click has no command line and just shows the window.
    /// </summary>
    internal static void OnRedirected(AppActivationArguments activation)
    {
        var commandLine = activation.Data is ILaunchActivatedEventArgs launch ? launch.Arguments : "";
        Shell.Dispatcher?.TryEnqueue(() => Shell.HandleStart(SplitArguments(commandLine)));
    }

    private static List<string> SplitArguments(string commandLine) =>
        commandLine.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(a => a.Trim('"')).ToList();
}
