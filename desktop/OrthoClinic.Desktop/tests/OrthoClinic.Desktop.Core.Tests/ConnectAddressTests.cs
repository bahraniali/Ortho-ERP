namespace OrthoClinic.Desktop.Core.Tests;

public class ConnectAddressTests
{
    private const string Fp = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    [Theory]
    [InlineData("192.168.1.10", "https://192.168.1.10:8100/")]
    [InlineData(" 192.168.1.10:9000/ ", "https://192.168.1.10:9000/")]
    [InlineData("https://clinic-pc.local", "https://clinic-pc.local:8100/")]
    [InlineData("https://clinic-pc.local:443", "https://clinic-pc.local/")]
    [InlineData("[fe80::1]:8200", "https://[fe80::1]:8200/")]
    public void Typed_addresses_become_https_base_urls(string typed, string expected)
    {
        var target = ConnectAddress.Parse(typed);
        Assert.Equal(expected, target.Url.ToString());
        Assert.Null(target.Fingerprint);
    }

    [Theory]
    [InlineData("")]
    [InlineData("http://192.168.1.10:8100")]
    [InlineData("https://192.168.1.10:8100/patients")]
    [InlineData("https://user:pass@192.168.1.10")]
    public void Refuses_what_is_not_a_clinic_server_address(string typed) =>
        Assert.Throws<FormatException>(() => ConnectAddress.Parse(typed));

    [Fact]
    public void Reads_the_qr_link_of_the_server_page()
    {
        var link = $"orthoclinic://connect?url={Uri.EscapeDataString("https://192.168.1.10:8100")}&fp={Fp.ToUpperInvariant()}&id=9f00";
        var target = ConnectAddress.Parse(link);
        Assert.Equal("https://192.168.1.10:8100/", target.Url.ToString());
        Assert.Equal(Fp, target.Fingerprint);
        Assert.Equal("9f00", target.ServerId);
    }

    [Theory]
    [InlineData("orthoclinic://connect?url=https%3A%2F%2F192.168.1.10%3A8100")]
    [InlineData("orthoclinic://connect?fp=" + Fp)]
    [InlineData("orthoclinic://other?url=https%3A%2F%2F192.168.1.10&fp=" + Fp)]
    public void A_link_needs_its_url_and_fingerprint(string link) =>
        Assert.Throws<FormatException>(() => ConnectAddress.ParseLink(link));
}
