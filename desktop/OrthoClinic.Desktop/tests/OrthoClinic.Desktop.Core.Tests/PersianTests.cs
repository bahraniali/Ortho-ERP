namespace OrthoClinic.Desktop.Core.Tests;

public class PersianTests
{
    private static readonly TimeZoneInfo Tehran = TimeZoneInfo.CreateCustomTimeZone("tehran", TimeSpan.FromMinutes(210), "Tehran", "Tehran");

    [Fact]
    public void Digits_are_persian() => Assert.Equal("نسخهٔ ۰.۱۱.۲", Persian.Digits("نسخهٔ 0.11.2"));

    [Fact]
    public void Dates_are_jalali_in_the_clinic_zone() =>
        Assert.Equal("۱۴۰۵/۰۸/۱۶ ۰۹:۳۰", Persian.DateTime(DateTimeOffset.Parse("2026-11-07T06:00:00Z"), Tehran));

    [Theory]
    [InlineData(5, "کمتر از یک دقیقه")]
    [InlineData(185, "۳ دقیقه")]
    [InlineData(7300, "۲ ساعت")]
    [InlineData(200000, "۲ روز")]
    public void Durations_are_rounded_for_people(long seconds, string expected) => Assert.Equal(expected, Persian.Duration(seconds));
}
