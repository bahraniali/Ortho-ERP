namespace OrthoClinic.Desktop.Core.Tests;

public class DiscoveredServerTests
{
    private const string Fp = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    [Fact]
    public void Offers_the_announced_server_on_its_ipv4_address()
    {
        var target = DiscoveredServer.FromDnsSd("مطب دکتر نمونه", ["fe80::1", "2001:db8::5", "192.168.1.10"], 8100,
            ["v=1", $"id=9f00", $"fp={Fp}", "ver=0.11.2", "mode=standalone"]);
        Assert.NotNull(target);
        Assert.Equal("https://192.168.1.10:8100/", target.Url.ToString());
        Assert.Equal(Fp, target.Fingerprint);
        Assert.Equal("9f00", target.ServerId);
        Assert.Equal("مطب دکتر نمونه", target.Name);
    }

    [Theory]
    [InlineData("v=2", "fp=" + Fp)]
    [InlineData("v=1", "fp=nothex")]
    [InlineData("v=1", "id=1")]
    public void Ignores_answers_it_does_not_understand(string version, string other) =>
        Assert.Null(DiscoveredServer.FromDnsSd("x", ["192.168.1.10"], 8100, [version, other]));

    [Fact]
    public void Ignores_an_answer_without_a_usable_address() =>
        Assert.Null(DiscoveredServer.FromDnsSd("x", ["127.0.0.1", "fe80::1"], 8100, ["v=1", $"fp={Fp}"]));
}
