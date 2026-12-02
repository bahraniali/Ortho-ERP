// «خواندن QR از تصویر»: the person picks a picture of the QR code of «سرور مطب» (a screenshot, or a phone photo
// copied to this PC) and the connect link is read from it. Rules: big photos are scaled down to 1600 px first
// (enough for a QR code, and fast); a webcam scan is not offered (decisions/0371).
using OrthoClinic.Desktop.Core;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Pickers;

namespace OrthoClinic.Desktop.Services;

/// <summary>Reads the connect link from a picture file.</summary>
internal static class QrPicture
{
    private const uint MaxSide = 1600;

    /// <summary>The picture the person picks, or null when they cancel.</summary>
    public static async Task<StorageFile?> PickAsync(Microsoft.UI.Xaml.Window owner)
    {
        var picker = new FileOpenPicker { SuggestedStartLocation = PickerLocationId.PicturesLibrary, ViewMode = PickerViewMode.Thumbnail };
        foreach (var type in new[] { ".png", ".jpg", ".jpeg", ".bmp" }) picker.FileTypeFilter.Add(type);
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(owner)); // unpackaged apps must name the owner window
        return await picker.PickSingleFileAsync();
    }

    /// <summary>The text of the QR code in <paramref name="file"/>, or null when it has none or is not a picture.</summary>
    public static async Task<string?> ReadAsync(StorageFile file)
    {
        try
        {
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            var scale = Math.Min(1.0, (double)MaxSide / Math.Max(decoder.PixelWidth, decoder.PixelHeight));
            var transform = new BitmapTransform
            {
                ScaledWidth = (uint)Math.Max(1, decoder.PixelWidth * scale),
                ScaledHeight = (uint)Math.Max(1, decoder.PixelHeight * scale),
                InterpolationMode = BitmapInterpolationMode.Fant,
            };
            var pixels = await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied, transform,
                ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage);
            var bytes = pixels.DetachPixelData();
            return await Task.Run(() => QrDecoder.Decode(bytes, (int)transform.ScaledWidth, (int)transform.ScaledHeight));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
        {
            return null;
        }
    }
}
