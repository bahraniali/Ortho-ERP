using ZXing;
using ZXing.QrCode;

namespace OrthoClinic.Desktop.Core.Tests;

public class QrDecoderTests
{
    [Fact]
    public void Reads_the_connect_link_back_from_a_picture()
    {
        const string link = "orthoclinic://connect?url=https%3A%2F%2F192.168.1.10%3A8100&fp=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef&id=9f0011";
        var matrix = new QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, 300, 300);
        var pixels = new byte[matrix.Width * matrix.Height * 4];
        for (var y = 0; y < matrix.Height; y++)
        for (var x = 0; x < matrix.Width; x++)
        {
            var value = matrix[x, y] ? (byte)0 : (byte)255;
            var i = (y * matrix.Width + x) * 4;
            pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
            pixels[i + 3] = 255;
        }
        Assert.Equal(link, QrDecoder.Decode(pixels, matrix.Width, matrix.Height));
    }

    [Fact]
    public void A_picture_without_a_code_gives_nothing() =>
        Assert.Null(QrDecoder.Decode(Enumerable.Repeat((byte)255, 50 * 50 * 4).ToArray(), 50, 50));
}
