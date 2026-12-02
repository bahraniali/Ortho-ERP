// Turns the server's status (or its absence) into the Persian lines of «وضعیت سرور», the tray tooltip and the
// notifications. Rules: one line per part, each with a level; the overall level is the worst line; a
// notification is raised only when a line gets worse, so a problem is told once, not every poll. Texts match the
// web app's where it has one (the backup warning is the dashboard's sentence, contract 13.4).
// Must never: show error text from the server (it sends none) or decide anything for the clinic.
namespace OrthoClinic.Desktop.Core;

/// <summary>How a status line should look.</summary>
public enum StatusLevel
{
    /// <summary>Not in use here (e.g. sync on a clinic without the cloud copy); never raises the overall level.</summary>
    Off,
    Ok,
    Warning,
    Error,
}

/// <summary>A Windows service of the clinic server as this PC sees it.</summary>
public enum ServiceState
{
    Running,
    /// <summary>Starting, stopping or paused.</summary>
    Pending,
    Stopped,
    /// <summary>Not installed on this PC.</summary>
    Missing,
}

/// <summary>One line of the status page.</summary>
/// <param name="Key">Stable id of the line, for comparing two reports.</param>
public sealed record StatusLine(string Key, string Title, string Text, StatusLevel Level);

/// <summary>The status as the shell shows it.</summary>
public sealed record StatusReport(IReadOnlyList<StatusLine> Lines, StatusLevel Overall, string Summary)
{
    /// <summary>The two Windows services of contract 13.1, checked on the server PC only.</summary>
    public static readonly IReadOnlyList<(string Name, string Title)> Services =
    [
        ("OrthoClinicDB", "سرویس پایگاه داده"),
        ("OrthoClinicServer", "سرویس سرور مطب"),
    ];

    /// <summary>
    /// The report for <paramref name="status"/> (null: the server did not answer) and, on the server PC, the
    /// state of its services by name (null on a client PC). <paramref name="now"/> decides whether Core's cache
    /// is still valid.
    /// </summary>
    public static StatusReport Build(ServerStatus? status, IReadOnlyDictionary<string, ServiceState>? services, DateTimeOffset now)
    {
        var lines = new List<StatusLine>();
        if (services is not null) lines.AddRange(Services.Select(s => ServiceLine(s.Name, s.Title, services.GetValueOrDefault(s.Name, ServiceState.Missing))));
        lines.Add(status is null
            ? new StatusLine("server", "سرور مطب", "در دسترس نیست؛ روشن بودن رایانهٔ سرور و شبکه را بررسی کنید", StatusLevel.Error)
            : new StatusLine("server", "سرور مطب", $"در دسترس (نسخهٔ {Persian.Digits(status.Version)})", StatusLevel.Ok));
        if (status is not null)
        {
            lines.Add(DatabaseLine(status.Database));
            lines.Add(WorkerLine(status.Worker));
            lines.Add(SyncLine(status.Sync));
            if (status.Backup.State != "off") lines.Add(BackupLine(status.Backup));
            lines.Add(CoreLine(status.Core, now));
        }
        var overall = lines.Select(l => l.Level).DefaultIfEmpty(StatusLevel.Ok).Max();
        if (overall == StatusLevel.Off) overall = StatusLevel.Ok;
        var problem = lines.Where(l => l.Level == overall && overall >= StatusLevel.Warning).FirstOrDefault();
        var summary = problem is null ? "سرور مطب سالم است" : $"{problem.Title}: {problem.Text}";
        return new StatusReport(lines, overall, summary);
    }

    /// <summary>The clinic mode of contract 4.1 in the words of «نسخهٔ ابری» (contract 4.3).</summary>
    public static string ModeName(string mode) => mode switch
    {
        "standalone" => "فقط سرور مطب",
        "primary" => "سرور مطب + نسخهٔ ابری",
        "mirror" => "نسخهٔ ابری (آینهٔ مطب)",
        "cloud" => "نسخهٔ ابری",
        _ => mode,
    };

    /// <summary>
    /// The lines of <paramref name="current"/> that got worse since <paramref name="previous"/>, to show as
    /// notifications. On the first poll (<paramref name="previous"/> null) only errors count: a warning that
    /// stays for weeks (no internet on a desktop-only clinic) must not greet the staff at every Windows start.
    /// </summary>
    public static IReadOnlyList<StatusLine> Worsened(StatusReport? previous, StatusReport current)
    {
        var before = previous?.Lines.ToDictionary(l => l.Key, l => l.Level) ?? [];
        var threshold = previous is null ? StatusLevel.Error : StatusLevel.Warning;
        return current.Lines
            .Where(l => l.Level >= threshold && l.Level > before.GetValueOrDefault(l.Key, StatusLevel.Ok))
            .ToList();
    }

    private static StatusLine ServiceLine(string name, string title, ServiceState state) => state switch
    {
        ServiceState.Running => new($"service:{name}", title, "در حال اجرا", StatusLevel.Ok),
        ServiceState.Pending => new($"service:{name}", title, "در حال راه‌اندازی یا توقف", StatusLevel.Warning),
        ServiceState.Stopped => new($"service:{name}", title, "متوقف است", StatusLevel.Error),
        _ => new($"service:{name}", title, "روی این رایانه نصب نشده است", StatusLevel.Error),
    };

    private static StatusLine DatabaseLine(ServerStatus.DatabasePart database) => database.State == "ok"
        ? new("database", "پایگاه داده", "سالم", StatusLevel.Ok)
        : new("database", "پایگاه داده", "پاسخ نمی‌دهد", StatusLevel.Error);

    private static StatusLine WorkerLine(ServerStatus.WorkerPart worker) => worker.State switch
    {
        "ok" => new("worker", "کارهای خودکار", "فعال", StatusLevel.Ok),
        "bad" => new("worker", "کارهای خودکار", "متوقف شده‌اند (یادآورها و پیامک‌ها فرستاده نمی‌شوند)", StatusLevel.Error),
        _ => new("worker", "کارهای خودکار", "خاموش", StatusLevel.Off),
    };

    private static StatusLine SyncLine(ServerStatus.SyncPart sync)
    {
        const string title = "همگام‌سازی با نسخهٔ ابری";
        var queue = $"{Persian.Number(sync.PendingRows)} تغییر" + (sync.FilesPending > 0 ? $" و {Persian.Number(sync.FilesPending)} فایل" : "") + " در صف";
        var last = sync.LastSuccessAt is { } at ? $"؛ آخرین ارسال {Persian.DateTime(at)}" : "";
        return sync.State switch
        {
            "off" => new("sync", title, "خاموش (فقط سرور مطب)", StatusLevel.Off),
            "ok" => new("sync", title, "به‌روز" + last, StatusLevel.Ok),
            "snapshot" => new("sync", title, "در حال بارگذاری اولیه به نسخهٔ ابری", StatusLevel.Ok),
            "behind" => new("sync", title, $"عقب است: {queue}" + (sync.LagSeconds is { } lag ? $"، تأخیر {Persian.Duration(lag)}" : ""), StatusLevel.Warning),
            "paused" => new("sync", title, $"متوقف شده است: {queue}", StatusLevel.Warning),
            _ => new("sync", title, $"ارسال ناموفق است: {queue}" + last, StatusLevel.Error),
        };
    }

    private static StatusLine BackupLine(ServerStatus.BackupPart backup)
    {
        const string title = "پشتیبان‌گیری";
        return backup.State switch
        {
            "ok" => new("backup", title, backup.LastSuccessAt is { } at ? $"آخرین پشتیبان {Persian.DateTime(at)}" : "انجام شده", StatusLevel.Ok),
            "unset" => new("backup", title, "پوشهٔ پشتیبان انتخاب نشده است (تنظیمات ← پشتیبان‌گیری)", StatusLevel.Warning),
            "late" => new("backup", title, "پشتیبان‌گیری بیش از ۳۶ ساعت است انجام نشده است", StatusLevel.Error),
            _ => new("backup", title, "آخرین پشتیبان‌گیری ناموفق بود", StatusLevel.Error),
        };
    }

    private static StatusLine CoreLine(ServerStatus.CorePart core, DateTimeOffset now)
    {
        const string title = "ارتباط با ارتو (پیامک، کیف پول، به‌روزرسانی)";
        if (core.CacheValidUntil is { } until && until < now)
            return new("core", title, "اطلاعات بسته‌ها بیش از ۱۴ روز است تازه نشده؛ کار مطب ادامه دارد، اینترنت سرور را وصل کنید", StatusLevel.Warning);
        return core.Reachable switch
        {
            true => new("core", title, "برقرار است", StatusLevel.Ok),
            false => new("core", title, "برقرار نیست؛ پیامک‌ها در صف می‌مانند و کار مطب ادامه دارد", StatusLevel.Warning),
            null => new("core", title, "هنوز بررسی نشده", StatusLevel.Off),
        };
    }
}
