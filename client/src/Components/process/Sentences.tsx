import { useState, type ReactNode } from 'react';
import { ChoiceCards, Modal, NumberInput } from '@/Components/ui';
import { ChevronDown, Plus, Trash2 } from '@/lib/icons';
import { newPhrase, PHRASE_MENU, phrasePieces, readSentences, sentencesCondition, type Phrase, type PhraseKind, type PhraseWords, type Piece } from './phrases';
import type { Condition } from './types';

/**
 * Conditions as sentences (decisions/0165): each line reads like Persian, and each blank is a
 * button that opens a short list or a number. Big enough to tap on a phone; no keys, no JSON.
 */

/** A tappable blank in a sentence: shows its value, opens its picker. */
export function Blank({ children, onClick, label }: { children: ReactNode; onClick: () => void; label: string }) {
    return (
        <button type="button" onClick={onClick} aria-label={label}
            className="mx-0.5 inline-flex min-h-9 items-center gap-0.5 rounded-xl border border-dashed border-brand-500 bg-brand-50 px-2 align-middle font-medium text-brand-700 hover:bg-brand-100">
            {children}
            <ChevronDown size={14} aria-hidden />
        </button>
    );
}

/** A small sheet with one question: a list to pick from, or a number. */
export function BlankPicker({ title, options, value, number, onPick, onClose }: {
    title: string; options?: Array<{ value: string; label: string }>; value: string | number; number?: { min: number; max: number; unit: string }; onPick: (v: string | number) => void; onClose: () => void;
}) {
    const [n, setN] = useState(String(value));
    return (
        <Modal open onClose={onClose} title={title}>
            {options ? (
                <ChoiceCards columns={2} value={String(value)} onChange={(v) => { onPick(v); onClose(); }} options={options} />
            ) : (
                <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const v = Math.min(number!.max, Math.max(number!.min, Number(n || number!.min))); onPick(v); onClose(); }}>
                    <label className="flex items-center gap-2">
                        <NumberInput className="input w-28" autoFocus value={n} onChange={(e) => setN(e.target.value)} />
                        <span className="text-muted">{number!.unit}</span>
                    </label>
                    <button type="submit" className="btn-primary justify-self-end">تأیید</button>
                </form>
            )}
        </Modal>
    );
}

type BlankName = Exclude<Piece, string>['blank'];

/** One phrase as a sentence with blanks; a change of a blank comes back as the changed phrase. */
function PhraseLine({ phrase, words, onChange, onRemove }: { phrase: Phrase; words: PhraseWords; onChange: (p: Phrase) => void; onRemove?: () => void }) {
    const [open, setOpen] = useState<BlankName | null>(null);
    const stage = 'stage' in phrase ? words.stages.find((s) => s.key === phrase.stage) : undefined;
    const pick = (v: string | number) => {
        if (open === 'stage' && 'stage' in phrase) {
            const next = words.stages.find((s) => s.key === v);
            onChange({ ...phrase, stage: String(v), ...('outcome' in phrase ? { outcome: next?.outcomes[0]?.key ?? '' } : {}) } as Phrase);
        } else if (open) onChange({ ...phrase, [open]: v } as Phrase);
    };
    const picker = (): ReactNode => {
        switch (open) {
            case 'doc':
                return <BlankPicker title="کدام مدرک؟" value={'doc' in phrase ? phrase.doc : ''} options={Object.entries(words.documents).map(([value, label]) => ({ value, label }))} onPick={pick} onClose={() => setOpen(null)} />;
            case 'item':
                return <BlankPicker title="کدام سؤال سابقهٔ پزشکی؟" value={'item' in phrase ? phrase.item : ''} options={Object.entries(words.medical).map(([value, label]) => ({ value, label }))} onPick={pick} onClose={() => setOpen(null)} />;
            case 'stage':
                return <BlankPicker title="کدام مرحله؟" value={'stage' in phrase ? phrase.stage : ''} options={words.stages.map((s) => ({ value: s.key, label: s.label }))} onPick={pick} onClose={() => setOpen(null)} />;
            case 'outcome':
                return <BlankPicker title="کدام نتیجه؟" value={'outcome' in phrase ? phrase.outcome : ''} options={(stage?.outcomes ?? []).map((o) => ({ value: o.key, label: o.label }))} onPick={pick} onClose={() => setOpen(null)} />;
            case 'years':
                return <BlankPicker title="چند سال؟" value={'years' in phrase ? phrase.years : 18} number={{ min: 1, max: 120, unit: 'سال' }} onPick={pick} onClose={() => setOpen(null)} />;
            case 'times':
                return <BlankPicker title="چند بار؟" value={'times' in phrase ? phrase.times : 1} number={{ min: 1, max: 99, unit: 'بار' }} onPick={pick} onClose={() => setOpen(null)} />;
            case 'days':
                return <BlankPicker title="چند روز؟" value={'days' in phrase ? phrase.days : 7} number={{ min: 0, max: 730, unit: 'روز' }} onPick={pick} onClose={() => setOpen(null)} />;
            default:
                return null;
        }
    };
    return (
        <div className="flex items-start gap-1 rounded-xl bg-canvas px-2 py-1.5">
            <p className="flex-1 text-[14px] leading-10">
                {phrasePieces(phrase, words).map((x, i) => (typeof x === 'string' ? <span key={i}> {x} </span> : <Blank key={i} label={x.text} onClick={() => setOpen(x.blank)}>{x.text}</Blank>))}
            </p>
            {onRemove && <button type="button" className="btn-ghost min-h-10 min-w-10 text-bad" aria-label="حذف شرط" onClick={onRemove}><Trash2 size={15} /></button>}
            {picker()}
        </div>
    );
}

/** The phrase menu, grouped, for adding a sentence. */
function AddPhrase({ words, onAdd, more }: { words: PhraseWords; onAdd: (p: Phrase) => void; more: boolean }) {
    const [open, setOpen] = useState(false);
    const groups = [...new Set(PHRASE_MENU.map((m) => m.group))];
    const offered = (k: PhraseKind) => (k.startsWith('stage_') ? words.stages.length > 0 : k.startsWith('medical_yes') || k.startsWith('medical_no') ? Object.keys(words.medical).length > 0 : true);
    return (
        <>
            <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => setOpen(true)}><Plus size={15} />{more ? 'و شرط دیگر' : 'شرط'}</button>
            <Modal open={open} onClose={() => setOpen(false)} title="چه شرطی؟">
                <div className="grid gap-4">
                    {groups.map((g) => (
                        <section key={g} className="grid gap-1.5">
                            <h3 className="text-[12px] text-muted">{g}</h3>
                            {PHRASE_MENU.filter((m) => m.group === g && offered(m.kind)).map((m) => (
                                <button key={m.kind} type="button" className="btn-secondary min-h-11 justify-start text-start" onClick={() => { onAdd(newPhrase(m.kind, words)); setOpen(false); }}>{m.label}</button>
                            ))}
                        </section>
                    ))}
                </div>
            </Modal>
        </>
    );
}

/**
 * A condition edited as sentences. Empty means «همیشه» where `allowEmpty`, otherwise the first
 * sentence cannot be removed. A condition no phrase can say is shown as «شرط پیشرفته» and kept as
 * it is until the clinic replaces it.
 */
export function SentenceEditor({ value, onChange, words, allowEmpty = false, emptyText = 'همیشه، بدون شرط' }: {
    value: Condition | undefined; onChange: (c: Condition | undefined) => void; words: PhraseWords; allowEmpty?: boolean; emptyText?: string;
}) {
    const s = readSentences(value);
    if (!s) {
        return (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2 text-[13px]">
                <span className="text-muted">شرط پیشرفته‌ای که با جمله گفته نمی‌شود؛ همان‌طور می‌ماند.</span>
                <button type="button" className="btn-ghost text-[13px]" onClick={() => onChange(allowEmpty ? undefined : sentencesCondition({ join: 'all', items: [newPhrase('doc_missing', words)] }))}>جایگزینی با جمله</button>
            </div>
        );
    }
    const set = (items: Phrase[], join = s.join) => onChange(sentencesCondition({ join, items }));
    return (
        <div className="grid gap-1.5">
            {s.items.length > 1 && (
                <ChoiceCards size="sm" columns={2} value={s.join} onChange={(j) => set(s.items, j)} options={[{ value: 'all', label: 'همهٔ این‌ها برقرار باشد' }, { value: 'any', label: 'دست‌کم یکی برقرار باشد' }]} />
            )}
            {s.items.map((p, i) => (
                <PhraseLine key={i} phrase={p} words={words}
                    onChange={(x) => set(s.items.map((y, j) => (j === i ? x : y)))}
                    onRemove={allowEmpty || s.items.length > 1 ? () => set(s.items.filter((_, j) => j !== i)) : undefined} />
            ))}
            {s.items.length === 0 && <p className="px-1 text-[13px] text-faint">{emptyText}</p>}
            {s.items.length < 10 && <AddPhrase words={words} more={s.items.length > 0} onAdd={(p) => set([...s.items, p])} />}
        </div>
    );
}
