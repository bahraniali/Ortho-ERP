// Polls the saved server's status every 15 seconds on the UI thread and tells the window, the tray and the
// notifications. Rules: one poll at a time; on the server PC the two Windows services are checked too (contract
// 13.5); a notification only for a line that got worse (StatusReport.Worsened), so nobody is nagged every poll.
using Microsoft.UI.Dispatching;
using OrthoClinic.Desktop.Core;

namespace OrthoClinic.Desktop.Services;

/// <summary>The shell's status poller.</summary>
internal sealed class StatusMonitor
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(15);
    private DispatcherQueueTimer? _timer;
    private bool _polling;

    /// <summary>The last report, or null before the first poll.</summary>
    public StatusReport? Latest { get; private set; }

    /// <summary>The last status JSON, or null when the server did not answer.</summary>
    public ServerStatus? LatestStatus { get; private set; }

    /// <summary>Raised on the UI thread after every poll.</summary>
    public event Action<StatusReport>? Updated;

    /// <summary>Starts polling (the first poll at once).</summary>
    public void Start()
    {
        _timer = Shell.Dispatcher!.CreateTimer();
        _timer.Interval = Interval;
        _timer.Tick += async (_, _) => await PollAsync();
        _timer.Start();
        _ = PollAsync();
    }

    /// <summary>Stops polling.</summary>
    public void Stop() => _timer?.Stop();

    /// <summary>Forgets the last report (another server is being set up).</summary>
    public void Reset()
    {
        Latest = null;
        LatestStatus = null;
    }

    /// <summary>Polls once now; does nothing while not set up or while a poll runs. Side effects: notifications.</summary>
    public async Task PollAsync()
    {
        if (_polling || Shell.Settings is not { } settings || Shell.Http is not { } http) return;
        _polling = true;
        try
        {
            var services = settings.Role == ShellRole.Server ? await Task.Run(WindowsServices.QueryClinicServices) : null;
            var status = await ServerClient.GetStatusAsync(http, new Uri(settings.Url));
            var report = StatusReport.Build(status, services, DateTimeOffset.UtcNow);
            foreach (var line in StatusReport.Worsened(Latest, report)) Notifier.Show(line.Title, line.Text);
            Latest = report;
            LatestStatus = status;
            Updated?.Invoke(report);
        }
        finally
        {
            _polling = false;
        }
    }
}
