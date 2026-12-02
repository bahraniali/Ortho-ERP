namespace OrthoClinic.Desktop.Core.Tests;

public class CertificatePinTests
{
    [Fact]
    public void Trusts_a_server_certificate_issued_by_the_pinned_ca_without_the_ca_in_the_chain()
    {
        using var ca = TestCertificates.Ca();
        using var server = TestCertificates.Server(ca);
        Assert.True(CertificatePin.IsTrusted(server, [], ca, CaFingerprint.Of(ca)));
    }

    [Fact]
    public void Refuses_a_certificate_from_another_ca_with_the_same_name()
    {
        using var ca = TestCertificates.Ca();
        using var impostor = TestCertificates.Ca();
        using var server = TestCertificates.Server(impostor);
        Assert.False(CertificatePin.IsTrusted(server, [impostor], ca, CaFingerprint.Of(ca)));
    }

    [Fact]
    public void Refuses_when_the_stored_ca_is_not_the_pin()
    {
        using var ca = TestCertificates.Ca();
        using var other = TestCertificates.Ca();
        using var server = TestCertificates.Server(ca);
        Assert.False(CertificatePin.IsTrusted(server, [], ca, CaFingerprint.Of(other)));
    }

    [Fact]
    public void Refuses_an_expired_server_certificate()
    {
        using var ca = TestCertificates.Ca();
        using var server = TestCertificates.Server(ca, notBefore: DateTimeOffset.UtcNow.AddHours(-12), notAfter: DateTimeOffset.UtcNow.AddMinutes(-5));
        Assert.False(CertificatePin.IsTrusted(server, [], ca, CaFingerprint.Of(ca)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not a fingerprint")]
    public void Answers_false_for_a_pin_that_is_not_a_fingerprint_instead_of_throwing(string pin)
    {
        using var ca = TestCertificates.Ca();
        using var server = TestCertificates.Server(ca);
        Assert.False(CertificatePin.IsTrusted(server, [], ca, pin));
    }
}
