/**
 * The tablet half of «ساخت سند» (decisions/0332): who signs (the patient or a guardian on file, a mobile not needed),
 * the drawing pad and «ثبت امضا». GeneratedDocument holds the state and sends it; this only draws it.
 */
import { Field } from '@/Components/ui';
import SignaturePad from '@/Components/forms/SignaturePad';
import { Check, Loader2 } from '@/lib/icons';

interface Props {
    signers: Array<{ key: string; label: string }>;
    signer: string;
    onSigner: (key: string) => void;
    drawing: string;
    onDrawing: (png: string) => void;
    canSign: boolean;
    busy: boolean;
    onSign: () => void;
    onClose: () => void;
}

export default function TabletSign({ signers, signer, onSigner, drawing, onDrawing, canSign, busy, onSign, onClose }: Props) {
    return (
        <>
            {!signers.length ? <p className="text-[13px] text-bad">ولی بیمار در پرونده ثبت نشده است؛ اول او را در «همراه و سرپرست» ثبت کنید.</p> : (
                <>
                    <Field label="امضاکننده">
                        <select className="input" value={signer} onChange={(e) => onSigner(e.target.value)}>
                            {signers.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                        </select>
                    </Field>
                    <SignaturePad label="امضای سند" value={drawing} onChange={onDrawing} />
                </>
            )}
            <p className="text-[12px] text-muted">تبلت را به امضاکننده بدهید تا متن بالا را بخواند و امضا کند. سند با همین امضا در «مدارک» بیمار و اپلیکیشن او ثبت می‌شود و تغییر نمی‌کند.</p>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                <button type="button" className="btn-primary" disabled={!canSign || !signer || !drawing} onClick={onSign}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}ثبت امضا</button>
            </div>
        </>
    );
}
