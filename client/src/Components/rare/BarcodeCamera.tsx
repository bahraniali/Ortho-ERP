/**
 * Reading a barcode with the phone's or tablet's camera at the unit (phase 11.6, decisions/0121),
 * through the browser's BarcodeDetector. A keyboard-style scanner needs none of this: it types into
 * the code field. Loaded only when the camera button is pressed.
 *
 * Rules: the picture is read in this browser only and never kept; the first code read closes it.
 * Never: send a frame anywhere.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from '@/lib/icons';

/** The part of BarcodeDetector used here (not in TypeScript's DOM types yet). */
interface Detector { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> }
type DetectorClass = new (options?: { formats?: string[] }) => Detector;

/** The barcodes on supply packs: EAN/UPC on retail packs, Code 128 and Data Matrix on medical ones (GS1). */
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'code_128', 'code_39', 'data_matrix', 'qr_code'];

const detectorClass = () => (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

export default function BarcodeCamera({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
    const video = useRef<HTMLVideoElement>(null);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        let stream: MediaStream | null = null;
        let timer = 0;
        let done = false;
        const Detector = detectorClass()!;
        const detector = new Detector({ formats: FORMATS });
        const look = async () => {
            if (done || !video.current) return;
            const codes = await detector.detect(video.current).catch(() => []);
            if (codes[0]?.rawValue) {
                done = true;
                onCode(codes[0].rawValue);
                return;
            }
            timer = window.setTimeout(look, 250);
        };
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
            stream = s;
            if (!video.current) return;
            video.current.srcObject = s;
            void video.current.play().then(look);
        }).catch(() => setProblem('دوربین در دسترس نیست یا اجازه داده نشد.'));
        return () => {
            done = true;
            clearTimeout(timer);
            stream?.getTracks().forEach((t) => t.stop());
        };
    }, [onCode]);
    return (
        <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={video} className="block max-h-64 w-full object-cover" muted playsInline />
            <button type="button" className="absolute end-2 top-2 rounded-full bg-black/60 p-2 text-white" aria-label="بستن دوربین" onClick={onClose}><X size={16} /></button>
            <p className="absolute inset-x-0 bottom-0 bg-black/50 px-3 py-1 text-center text-[12px] text-white">{problem ?? 'بارکد بسته را جلوی دوربین بگیرید.'}</p>
        </div>
    );
}
