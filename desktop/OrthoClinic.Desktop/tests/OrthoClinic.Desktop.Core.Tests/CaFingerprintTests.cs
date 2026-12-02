using System.Security.Cryptography;

namespace OrthoClinic.Desktop.Core.Tests;

public class CaFingerprintTests
{
    [Fact]
    public void Is_the_lowercase_sha256_of_the_der_bytes()
    {
        using var ca = TestCertificates.Ca();
        Assert.Equal(Convert.ToHexString(SHA256.HashData(ca.RawData)).ToLowerInvariant(), CaFingerprint.Of(ca));
    }

    [Fact]
    public void Accepts_the_grouped_form_people_copy()
    {
        using var ca = TestCertificates.Ca();
        var hex = CaFingerprint.Of(ca);
        Assert.Equal(hex, CaFingerprint.Normalize(CaFingerprint.Grouped(hex)));
        Assert.Equal(hex, CaFingerprint.Normalize(hex.ToUpperInvariant()));
        Assert.Equal(hex[..16].ToUpperInvariant(), CaFingerprint.ShortCode(hex).Replace(":", ""));
    }

    [Theory]
    [InlineData("")]
    [InlineData("abc")]
    [InlineData("zz00000000000000000000000000000000000000000000000000000000000000")]
    public void Rejects_anything_else(string text)
    {
        Assert.False(CaFingerprint.IsValid(text));
        Assert.Throws<FormatException>(() => CaFingerprint.Normalize(text));
    }
}
