// Reads the connect QR code of «سرور مطب» from a picture (a screenshot or a phone photo copied to the PC).
// Rules: QR codes only; the text is returned as is and parsed by ConnectAddress.ParseLink like a typed link.
using ZXing;
using ZXing.Common;

namespace OrthoClinic.Desktop.Core;

/// <summary>Decodes a QR code from raw pixels.</summary>
public static class QrDecoder
{
    /// <summary>
    /// The text of the first QR code in a picture of <paramref name="width"/> × <paramref name="height"/> pixels in
    /// BGRA order (what Windows' BitmapDecoder gives), or null when there is none.
    /// </summary>
    public static string? Decode(byte[] bgra, int width, int height)
    {
        var source = new RGBLuminanceSource(bgra, width, height, RGBLuminanceSource.BitmapFormat.BGRA32);
        var reader = new BarcodeReaderGeneric
        {
            AutoRotate = true,
            Options = new DecodingOptions { TryHarder = true, PossibleFormats = [BarcodeFormat.QR_CODE] },
        };
        return reader.Decode(source)?.Text;
    }
}
