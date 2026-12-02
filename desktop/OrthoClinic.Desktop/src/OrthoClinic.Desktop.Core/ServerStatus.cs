// The JSON of GET /api/desktop/v1/status (docs/desktop/contract.md 4.5, owned by the edition stream), as read by
// the shell. Rules: names exactly the contract's (a test reads the contract's example with unknown members
// disallowed); unknown members are ignored at run time so a newer server never breaks an older shell.
// The endpoint carries no patient data, error text or secrets, and neither does this model.
using System.Text.Json.Serialization;

namespace OrthoClinic.Desktop.Core;

/// <summary>The clinic server's status for the shell.</summary>
public sealed class ServerStatus
{
    [JsonPropertyName("product")] public string Product { get; init; } = "";
    [JsonPropertyName("version")] public string Version { get; init; } = "";
    /// <summary>`cloud` or `desktop`.</summary>
    [JsonPropertyName("edition")] public string Edition { get; init; } = "";
    /// <summary>`standalone`, `primary`, `mirror` or `cloud`.</summary>
    [JsonPropertyName("mode")] public string Mode { get; init; } = "";
    [JsonPropertyName("server_id")] public string ServerId { get; init; } = "";
    [JsonPropertyName("server_time")] public DateTimeOffset? ServerTime { get; init; }
    [JsonPropertyName("database")] public DatabasePart Database { get; init; } = new();
    [JsonPropertyName("worker")] public WorkerPart Worker { get; init; } = new();
    [JsonPropertyName("sync")] public SyncPart Sync { get; init; } = new();
    [JsonPropertyName("backup")] public BackupPart Backup { get; init; } = new();
    [JsonPropertyName("core")] public CorePart Core { get; init; } = new();
    [JsonPropertyName("tls")] public TlsPart Tls { get; init; } = new();

    /// <summary>`database`: `ok` or `bad` (then the server answered 503).</summary>
    public sealed class DatabasePart
    {
        [JsonPropertyName("state")] public string State { get; init; } = "bad";
    }

    /// <summary>`worker`: `ok`, `bad` or `off`, with its last heartbeat.</summary>
    public sealed class WorkerPart
    {
        [JsonPropertyName("state")] public string State { get; init; } = "off";
        [JsonPropertyName("last_beat_at")] public DateTimeOffset? LastBeatAt { get; init; }
    }

    /// <summary>`sync`: `off`, `ok`, `behind`, `error`, `snapshot` or `paused`, with the queue.</summary>
    public sealed class SyncPart
    {
        [JsonPropertyName("state")] public string State { get; init; } = "off";
        [JsonPropertyName("pending_rows")] public long PendingRows { get; init; }
        [JsonPropertyName("lag_seconds")] public long? LagSeconds { get; init; }
        [JsonPropertyName("last_success_at")] public DateTimeOffset? LastSuccessAt { get; init; }
        [JsonPropertyName("files_pending")] public long FilesPending { get; init; }
    }

    /// <summary>`backup`: `off`, `unset`, `ok`, `late` or `failed`.</summary>
    public sealed class BackupPart
    {
        [JsonPropertyName("state")] public string State { get; init; } = "off";
        [JsonPropertyName("last_success_at")] public DateTimeOffset? LastSuccessAt { get; init; }
        [JsonPropertyName("folder_set")] public bool FolderSet { get; init; }
    }

    /// <summary>`core`: whether Ortho Core answered last time, and until when its cached answers count.</summary>
    public sealed class CorePart
    {
        [JsonPropertyName("reachable")] public bool? Reachable { get; init; }
        [JsonPropertyName("cache_valid_until")] public DateTimeOffset? CacheValidUntil { get; init; }
    }

    /// <summary>`tls`: the LAN CA fingerprint, null when the server has no LAN certificate.</summary>
    public sealed class TlsPart
    {
        [JsonPropertyName("ca_fingerprint")] public string? CaFingerprint { get; init; }
    }
}
