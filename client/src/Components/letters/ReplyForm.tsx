/**
 * The recipient's answer on the letter's link (decisions/0089): a written reply, or the ready-made
 * health clearance form (outcome, the points a dentist must know, a note). One answer per letter.
 */
import { useForm } from '@inertiajs/react';
import { Send } from '@/lib/icons';

export interface ReplyChoices { kind: 'text' | 'clearance'; outcomes: Record<string, string>; points: Record<string, string> }

/** The external doctor's own choice to hear from Ortho (decisions/0092); shown only on the link. */
function OrthoContact({ data, set }: { data: { ortho_contact: boolean; contact_mobile: string; specialty: string }; set: (k: 'ortho_contact' | 'contact_mobile' | 'specialty', v: string | boolean) => void }) {
    return (
        <div className="grid gap-2 rounded-xl bg-canvas p-3">
            <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={data.ortho_contact} onChange={(e) => set('ortho_contact', e.target.checked)} />مایلم تیم «ارتو» دربارهٔ نرم‌افزار مطب و نامه‌نگاری امن با من تماس بگیرد (اختیاری).</label>
            {data.ortho_contact && (
                <>
                    <input className="input ltr min-h-11" inputMode="tel" placeholder="09xxxxxxxxx" value={data.contact_mobile} onChange={(e) => set('contact_mobile', e.target.value)} />
                    <input className="input min-h-11" placeholder="تخصص (اختیاری)" value={data.specialty} onChange={(e) => set('specialty', e.target.value)} />
                </>
            )}
        </div>
    );
}

/** `action` is where the answer posts; `withName` asks the recipient's name (the link), a signed-in colleague's is known. */
export default function ReplyForm({ action, choices, withName = true }: { action: string; choices: ReplyChoices; withName?: boolean }) {
    const form = useForm({ name: '', text: '', outcome: '', points: [] as string[], note: '', ortho_contact: false, contact_mobile: '', specialty: '' });
    const clearance = choices.kind === 'clearance';
    const toggle = (code: string) => form.setData('points', form.data.points.includes(code) ? form.data.points.filter((c) => c !== code) : [...form.data.points, code]);
    return (
        <form className="mt-5 grid gap-3 rounded-xl border border-line-strong p-4" onSubmit={(e) => { e.preventDefault(); form.post(action, { preserveScroll: true }); }}>
            <p className="font-medium">{clearance ? 'فرم آمادگی برای درمان' : 'پاسخ شما'}</p>
            {clearance ? (
                <>
                    <div className="grid gap-2" role="radiogroup" aria-label="نتیجه">
                        {Object.entries(choices.outcomes).map(([code, label]) => (
                            <label key={code} className="flex items-center gap-2 text-[14px]"><input type="radio" name="outcome" checked={form.data.outcome === code} onChange={() => form.setData('outcome', code)} />{label}</label>
                        ))}
                    </div>
                    <fieldset className="grid gap-2">
                        <legend className="mb-1 text-[13px] text-muted">ملاحظات (هر کدام که هست)</legend>
                        {Object.entries(choices.points).map(([code, label]) => (
                            <label key={code} className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={form.data.points.includes(code)} onChange={() => toggle(code)} />{label}</label>
                        ))}
                    </fieldset>
                    <textarea className="input min-h-24" placeholder="توضیح، داروها، احتیاط‌ها" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} />
                </>
            ) : (
                <textarea className="input min-h-32" placeholder="پاسخ یا نظر شما" value={form.data.text} onChange={(e) => form.setData('text', e.target.value)} />
            )}
            {withName && <input className="input min-h-11" placeholder="نام و نام خانوادگی شما" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} />}
            {withName && <OrthoContact data={form.data} set={(k, v) => form.setData((d) => ({ ...d, [k]: v }))} />}
            {Object.values(form.errors)[0] && <p role="alert" className="text-[13px] text-bad">{Object.values(form.errors)[0]}</p>}
            <button type="submit" className="btn-primary min-h-11" disabled={form.processing}><Send size={18} />ارسال پاسخ</button>
        </form>
    );
}
