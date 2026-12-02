/**
 * «یادداشت با قلم» on the record's documents tab (decisions/0333): write or sketch on the clinic's tablet with a pen or
 * a finger, on a blank or lined page or a chart of the teeth, and keep it in «مدارک» as a «یادداشت دست‌نویس». The
 * patient app never shows it (domain/patients/documents.ts).
 */
import { router } from '@inertiajs/react';
import { useRef, useState } from 'react';
import DrawingBoard, { type Background, type DrawingBoardApi } from '@/Components/forms/DrawingBoard';
import { Card, ChoiceCards, Field, Modal } from '@/Components/ui';
import { JsonError, uploadFile } from '@/lib/http';
import { Loader2, Pencil, Save } from '@/lib/icons';

const BACKGROUNDS: Array<{ value: Background; label: string }> = [
    { value: 'blank', label: 'صفحهٔ سفید' },
    { value: 'lined', label: 'خط‌دار' },
    { value: 'teeth', label: 'نمودار دندان‌ها' },
];

export default function PenNoteCard({ patientId }: { patientId: number }) {
    const [open, setOpen] = useState(false);
    return (
        <Card title={<span className="flex items-center gap-2"><Pencil size={16} />یادداشت با قلم</span>} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}><Pencil size={16} />یادداشت تازه</button>}>
            <p className="text-[13px] text-muted">روی تبلت مطب با قلم یا انگشت بنویسید یا روی نمودار دندان‌ها علامت بزنید؛ در «مدارک» با نوع «یادداشت دست‌نویس» می‌ماند و بیمار آن را نمی‌بیند.</p>
            {open && <PenNote patientId={patientId} onClose={() => setOpen(false)} />}
        </Card>
    );
}

function PenNote({ patientId, onClose }: { patientId: number; onClose: () => void }) {
    const board = useRef<DrawingBoardApi>(null);
    const [title, setTitle] = useState('');
    const [background, setBackground] = useState<Background>('blank');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async () => {
        const png = await board.current?.exportPng();
        if (!png) return setError('چیزی ننوشته‌اید.');
        setBusy(true);
        setError(null);
        try {
            const query = new URLSearchParams({ kind: 'handwritten_note', title: title.trim() || 'یادداشت دست‌نویس' });
            await uploadFile(`${route('patients.documents.upload', patientId)}?${query}`, new File([png], 'note.png', { type: 'image/png' }));
            router.reload({ only: ['documents'] });
            onClose();
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'یادداشت ذخیره نشد.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal open onClose={onClose} title="یادداشت با قلم" wide>
            <div className="grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="عنوان (اختیاری)"><input className="input" value={title} placeholder="یادداشت دست‌نویس" onChange={(e) => setTitle(e.target.value)} /></Field>
                    <Field label="صفحه"><ChoiceCards columns={3} size="sm" label="صفحه" value={background} onChange={setBackground} options={BACKGROUNDS} /></Field>
                </div>
                <DrawingBoard ref={board} background={background} />
                {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}ذخیره در مدارک</button>
                </div>
            </div>
        </Modal>
    );
}
