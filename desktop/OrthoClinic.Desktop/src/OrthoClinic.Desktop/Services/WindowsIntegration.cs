// The shell's footprint in the current user's registry: «اجرا با روشن شدن ویندوز» (HKCU Run) and the
// orthoclinic:// link that the QR code and «سرور مطب» carry (HKCU Classes). Rules: per user only (no administrator
// rights), and both always point at the exe that is running, so a moved or updated install fixes itself on start.
// Must never: write under HKLM or register anything else.
using Microsoft.Win32;
using OrthoClinic.Desktop.Core;

namespace OrthoClinic.Desktop.Services;

/// <summary>Start with Windows and the link scheme.</summary>
internal static class WindowsIntegration
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValue = "OrthoClinic";

    private static string Exe => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "OrthoClinic.Desktop.exe");

    /// <summary>
    /// Whether the shell starts (in the tray, `--tray`) when this user signs in to Windows. Setting it writes or
    /// removes the HKCU Run value.
    /// </summary>
    public static bool StartsWithWindows
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue(RunValue) is string;
        }
        set
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (value) key.SetValue(RunValue, $"\"{Exe}\" --tray");
            else key.DeleteValue(RunValue, throwOnMissingValue: false);
        }
    }

    /// <summary>Registers orthoclinic:// for this user to open this exe with the link as its argument.</summary>
    public static void RegisterLinkScheme()
    {
        using var scheme = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + ConnectAddress.LinkScheme);
        scheme.SetValue("", "URL:Ortho Clinic");
        scheme.SetValue("URL Protocol", "");
        using var icon = scheme.CreateSubKey("DefaultIcon");
        icon.SetValue("", $"\"{Exe}\",0");
        using var command = scheme.CreateSubKey(@"shell\open\command");
        command.SetValue("", $"\"{Exe}\" \"%1\"");
    }
}
