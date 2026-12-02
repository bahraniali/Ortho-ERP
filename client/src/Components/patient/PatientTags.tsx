/**
 * «برچسب بیمار» (decisions/0204): the patient's labels in the page header, with a small editor for
 * whoever may change the record. Saving replaces the whole set; the server checks the limits.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge } from '@/Components/ui';
import { Check, Plus, X } from '@/lib/icons';

export default function PatientTags({ patientId, tags, known, canEdit }: { patientId: number; tags: string[]; known: string[]; canEdit: boolean }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState<string[]>(tags);
    const [word, setWord] = useState('');
    const [error, setError] = useState('');
    const add = (t: string) => {
        const v = t.trim();
        if (v && !draft.includes(v)) setDraft([...draft, v]);
        setWord('');
    };
    const save = () => {
        const list = word.trim() && !draft.includes(word.trim()) ? [...draft, word.trim()] : draft;
        router.put(route('patients.tags', patientId), { tags: list }, {
            preserveScroll: true,
            onSuccess: () => { setEditing(false); setWord(''); setError(''); },
            onError: (e) => setError(Object.values(e)[0] ?? ''),
        });
    };
    if (!editing) {
        return (
            <span className="flex flex-wrap items-center gap-1">
                {tags.map((t) => <Badge key={t}>{t}</Badge>)}
                {canEdit && (
                    <button type="button" className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-line px-2 py-0.5 text-[12px] text-muted hover:text-brand-700" onClick={() => { setDraft(tags); setEditing(true); }}>
                        <Plus size={12} />{tags.length ? 'برچسب‌ها' : 'برچسب'}
                    </button>
                )}
            </span>
        );
    }
    const suggestions = known.filter((t) => !draft.includes(t));
    return (
        <span className="flex w-full flex-wrap items-center gap-1">
            {draft.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 rounded-full bg-canvas px-2 py-0.5 text-[12px]">
                    {t}<button type="button" aria-label={`حذف ${t}`} onClick={() => setDraft(draft.filter((x) => x !== t))}><X size={12} /></button>
                </span>
            ))}
            <input className="input min-h-8 w-36 py-0.5 text-[12px]" value={word} maxLength={40} placeholder="برچسب تازه" aria-label="برچسب تازه"
                onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(word); } }} />
            {suggestions.slice(0, 8).map((t) => <button key={t} type="button" className="rounded-full border border-line px-2 py-0.5 text-[12px] text-muted hover:text-brand-700" onClick={() => add(t)}>+ {t}</button>)}
            <button type="button" className="btn-primary min-h-8 px-2 py-0.5 text-[12px]" onClick={save}><Check size={14} />ذخیره</button>
            <button type="button" className="btn-ghost min-h-8 px-2 py-0.5 text-[12px]" onClick={() => setEditing(false)}>انصراف</button>
            {error && <span className="w-full text-[12px] text-bad">{error}</span>}
        </span>
    );
}
