// Persian text helpers for the shell's own screens (the web pages format their own).
// Rules: digits are Persian, dates are Jalali in the PC's local time zone (the clinic's), durations are rounded
// for a person to read. Never used for values sent to the server.
using System.Globalization;

namespace OrthoClinic.Desktop.Core;

/// <summary>Formats numbers, dates and durations the way the clinic's web pages show them.</summary>
public static class Persian
{
    private static readonly PersianCalendar Calendar = new();

    /// <summary>The text with every ASCII digit replaced by its Persian digit.</summary>
    public static string Digits(string text)
    {
        var chars = text.ToCharArray();
        for (var i = 0; i < chars.Length; i++)
        {
            if (chars[i] is >= '0' and <= '9') chars[i] = (char)('۰' + (chars[i] - '0'));
        }
        return new string(chars);
    }

    /// <summary>A number in Persian digits.</summary>
    public static string Number(long value) => Digits(value.ToString(CultureInfo.InvariantCulture));

    /// <summary>"۱۴۰۵/۰۸/۱۶ ۰۹:۳۰": the Jalali date and time of <paramref name="at"/> in <paramref name="zone"/> (default: the PC's).</summary>
    public static string DateTime(DateTimeOffset at, TimeZoneInfo? zone = null)
    {
        var local = TimeZoneInfo.ConvertTime(at, zone ?? TimeZoneInfo.Local).DateTime;
        var text = string.Create(CultureInfo.InvariantCulture,
            $"{Calendar.GetYear(local):0000}/{Calendar.GetMonth(local):00}/{Calendar.GetDayOfMonth(local):00} {local:HH:mm}");
        return Digits(text);
    }

    /// <summary>A duration for a person: «کمتر از یک دقیقه», «۵ دقیقه», «۳ ساعت», «۲ روز».</summary>
    public static string Duration(long seconds)
    {
        if (seconds < 60) return "کمتر از یک دقیقه";
        if (seconds < 3600) return $"{Number(seconds / 60)} دقیقه";
        if (seconds < 86400) return $"{Number(seconds / 3600)} ساعت";
        return $"{Number(seconds / 86400)} روز";
    }
}
