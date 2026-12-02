namespace OrthoClinic.Desktop.Core.Tests;

public class StatusReportTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-11-07T06:00:00Z");

    private static ServerStatus Healthy(string backup = "ok", string sync = "off", bool? core = true) => new()
    {
        Version = "0.11.2",
        Edition = "desktop",
        Mode = "standalone",
        Database = new() { State = "ok" },
        Worker = new() { State = "ok" },
        Sync = new() { State = sync, PendingRows = 12, LagSeconds = 300 },
        Backup = new() { State = backup, LastSuccessAt = Now.AddHours(-3), FolderSet = backup != "unset" },
        Core = new() { Reachable = core },
    };

    [Fact]
    public void A_healthy_server_is_ok_and_says_so()
    {
        var report = StatusReport.Build(Healthy(), null, Now);
        Assert.Equal(StatusLevel.Ok, report.Overall);
        Assert.Equal("سرور مطب سالم است", report.Summary);
        Assert.Equal(StatusLevel.Off, report.Lines.Single(l => l.Key == "sync").Level);
        Assert.Contains("۰.۱۱.۲", report.Lines.Single(l => l.Key == "server").Text);
    }

    [Fact]
    public void An_unreachable_server_is_an_error_with_only_the_lines_it_can_know()
    {
        var services = new Dictionary<string, ServiceState> { ["OrthoClinicDB"] = ServiceState.Running, ["OrthoClinicServer"] = ServiceState.Stopped };
        var report = StatusReport.Build(null, services, Now);
        Assert.Equal(StatusLevel.Error, report.Overall);
        Assert.Equal(["service:OrthoClinicDB", "service:OrthoClinicServer", "server"], report.Lines.Select(l => l.Key));
        Assert.Equal("سرویس سرور مطب: متوقف است", report.Summary);
    }

    [Fact]
    public void A_late_backup_uses_the_dashboard_sentence()
    {
        var report = StatusReport.Build(Healthy(backup: "late"), null, Now);
        Assert.Equal(StatusLevel.Error, report.Overall);
        Assert.Equal("پشتیبان‌گیری بیش از ۳۶ ساعت است انجام نشده است", report.Lines.Single(l => l.Key == "backup").Text);
    }

    [Fact]
    public void The_cloud_edition_has_no_backup_line()
    {
        var report = StatusReport.Build(Healthy(backup: "off"), null, Now);
        Assert.DoesNotContain(report.Lines, l => l.Key == "backup");
    }

    [Fact]
    public void Sync_behind_shows_the_queue_and_the_lag()
    {
        var line = StatusReport.Build(Healthy(sync: "behind"), null, Now).Lines.Single(l => l.Key == "sync");
        Assert.Equal(StatusLevel.Warning, line.Level);
        Assert.Equal("عقب است: ۱۲ تغییر در صف، تأخیر ۵ دقیقه", line.Text);
    }

    [Fact]
    public void Core_offline_and_an_old_cache_warn_but_never_block()
    {
        Assert.Equal(StatusLevel.Warning, StatusReport.Build(Healthy(core: false), null, Now).Overall);
        var old = Healthy();
        old = new ServerStatus { Version = old.Version, Database = old.Database, Worker = old.Worker, Sync = old.Sync, Backup = old.Backup, Core = new() { Reachable = true, CacheValidUntil = Now.AddDays(-1) } };
        var line = StatusReport.Build(old, null, Now).Lines.Single(l => l.Key == "core");
        Assert.Equal(StatusLevel.Warning, line.Level);
        Assert.Contains("۱۴ روز", line.Text);
    }

    [Fact]
    public void Notifies_only_what_got_worse_and_only_errors_at_start()
    {
        var start = StatusReport.Build(Healthy(backup: "unset", core: false), null, Now);
        Assert.Empty(StatusReport.Worsened(null, start));

        var later = StatusReport.Build(Healthy(backup: "late", core: false), null, Now);
        Assert.Equal(["backup"], StatusReport.Worsened(start, later).Select(l => l.Key));
        Assert.Empty(StatusReport.Worsened(later, later));

        var down = StatusReport.Build(null, null, Now);
        Assert.Equal(["server"], StatusReport.Worsened(later, down).Select(l => l.Key));
    }

    [Fact]
    public void Modes_read_as_the_cloud_page_names_them()
    {
        Assert.Equal("فقط سرور مطب", StatusReport.ModeName("standalone"));
        Assert.Equal("سرور مطب + نسخهٔ ابری", StatusReport.ModeName("primary"));
    }
}
