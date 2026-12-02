/**
 * The contract and consent popups of «درمان‌ها» and of a treatment's page (decisions/0230, owner's ask
 * 2026-11-03): the clinic's general wording, or a category's or a treatment's own list of library clauses.
 * The nearest switched-on layer prints and sets the ones above it aside whole; the server picks it
 * (domain/services/contractLayers.ts) and sends what prints now, so this popup only edits one layer and
 * shows the result. A preview shows each picked clause with its fields named, before it is switched on.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Field, Modal, Toggle } from '@/Components/ui';
import LayerSource, { type LayerFrom } from './LayerSource';
import { ArrowDown, ArrowUp, Check, Copy, Plus, X } from '@/lib/icons';

export type DocKind = 'contract' | 'consent';
/** One layer as the server sends it. */
export interface Layer { scope: 'category' | 'service'; target_id: number; kind: DocKind; active: boolean; clauses: string[] }
/** A library clause with its text, for the pick list and the preview. */
export interface LibraryClause { code: string; kind: DocKind; title: string; body: string; condition: string }
/** Everything the popups need, sent by the server with «درمان‌ها» and a treatment's page. */
export interface ContractProps {
    layers: Layer[];
    clauses: LibraryClause[];
    fields: Record<string, string>;
    conditions: Record<string, string>;
    texts: Record<DocKind, string>;
    can_edit_texts: boolean;
    /** What prints now, by treatment id and by category id, as the layer it comes from. */
    now: { service: Record<number, Record<DocKind, LayerFrom>>; category: Record<number, Record<DocKind, LayerFrom>> };
}
/** Which layer a popup edits: the clinic's wording, or one category's or treatment's own list. */
export type LayerTarget = { scope: 'clinic' } | { scope: 'category' | 'service'; id: number; name: string };

export const DOC_LABELS: Record<DocKind, string> = { contract: 'قرارداد', consent: 'رضایت‌نامه' };

/** Moves the item at `i` by `by` places; the list's order is the printed order. */
const moved = (list: string[], i: number, by: number) => {
    const next = [...list];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    return next;
};

/**
 * One popup. Inputs: the layer it edits, the document, the server's contract props, `upper` (the clauses of
 * the nearest switched-on layer above, to start from; null when the clinic's wording is above) and `now`
 * (the layer that prints now for this place, named with the shared layer words).
 */
export default function ContractLayerEditor({ target, kind, contract, upper, now, onClose }: { target: LayerTarget; kind: DocKind; contract: ContractProps; upper: string[] | null; now: LayerFrom; onClose: () => void }) {
    const title = target.scope === 'clinic' ? `${DOC_LABELS[kind]} پیش‌فرض کلی مطب` : `${DOC_LABELS[kind]} «${target.name}»`;
    return (
        <Modal open onClose={onClose} title={title} wide>
            <p className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-canvas px-3 py-2 text-[13px]">الان چاپ می‌شود: <LayerSource from={now} place={target.scope === 'clinic' ? 'service' : target.scope} placeId={target.scope === 'clinic' ? undefined : target.id} /></p>
            {target.scope === 'clinic' ? <ClinicWording kind={kind} contract={contract} /> : <OwnLayer target={target} kind={kind} contract={contract} upper={upper} onClose={onClose} />}
        </Modal>
    );
}

/** The clinic's general wording, one term per line (documentTexts.ts): what prints where no layer is on. */
function ClinicWording({ kind, contract }: { kind: DocKind; contract: ContractProps }) {
    const form = useForm({ code: kind, body: contract.texts[kind] });
    return (
        <div className="grid gap-3">
            <p className="text-[13px] text-muted">هر درمانی که خودش یا دسته‌اش {DOC_LABELS[kind]} اختصاصی روشن ندارد این متن را چاپ می‌کند.</p>
            <Field label="بندها (هر خط یک بند)" error={form.errors.body}>
                <textarea className="input min-h-56 leading-7" value={form.data.body} readOnly={!contract.can_edit_texts} onChange={(e) => form.setData('body', e.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={route('settings.document_texts')} className="text-[13px] text-brand-700 hover:underline">کتابخانهٔ بندها</Link>
                {contract.can_edit_texts && <button type="button" className="btn-primary" disabled={form.processing || form.data.body === contract.texts[kind]} onClick={() => form.put(route('settings.document_texts.update'), { preserveScroll: true, preserveState: true })}><Check size={16} />ذخیره به‌عنوان نسخهٔ تازه</button>}
            </div>
        </div>
    );
}

/** A category's or a treatment's own list: its switch, the clauses in print order, and a preview. */
function OwnLayer({ target, kind, contract, upper, onClose }: { target: { scope: 'category' | 'service'; id: number; name: string }; kind: DocKind; contract: ContractProps; upper: string[] | null; onClose: () => void }) {
    const saved = contract.layers.find((l) => l.scope === target.scope && l.target_id === target.id && l.kind === kind);
    const [active, setActive] = useState(saved?.active ?? false);
    const [list, setList] = useState<string[]>(saved?.clauses ?? []);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const library = contract.clauses.filter((c) => c.kind === kind);
    const clauseOf = (code: string) => library.find((c) => c.code === code);
    const left = library.filter((c) => !list.includes(c.code));
    const place = target.scope === 'category' ? 'این دسته' : 'این درمان';
    const save = () =>
        router.put(target.scope === 'category' ? route('services.categories.contract', [target.id, kind]) : route('services.contract', [target.id, kind]), { active, clauses: list }, {
            preserveScroll: true,
            preserveState: true,
            onStart: () => setBusy(true),
            onFinish: () => setBusy(false),
            onError: (e) => setError(e.clauses ?? Object.values(e)[0] ?? null),
            onSuccess: onClose,
        });
    return (
        <div className="grid gap-4">
            <Toggle checked={active} onChange={setActive} label={`${DOC_LABELS[kind]} اختصاصی ${place} روشن باشد`} />
            <p className="-mt-2 text-[12px] text-muted">
                روشن که باشد، {target.scope === 'category' ? 'برای همهٔ درمان‌های این دسته و زیردسته‌هایش، مگر آن‌هایی که خودشان اختصاصی دارند، ' : ''}همین بندها جای متن بالاتر چاپ می‌شوند. خاموش که باشد، فهرست نگه داشته می‌شود.
            </p>
            {list.length ? (
                <ol className="grid gap-1.5">
                    {list.map((code, i) => {
                        const c = clauseOf(code);
                        return (
                            <li key={code} className="rounded-xl border border-line px-2 py-1.5 text-[13px]">
                                <div className="flex items-center gap-1">
                                    <span className="min-w-0 flex-1 font-medium">{c?.title ?? code} {!c && <Badge tone="warn">خاموش یا حذف‌شده</Badge>} {c && c.condition !== 'always' && <Badge tone="gray">{conditionLabel(c.condition, contract.conditions)}</Badge>}</span>
                                    <button type="button" className="btn-ghost min-h-8 px-1.5" aria-label="بالا" disabled={i === 0} onClick={() => setList(moved(list, i, -1))}><ArrowUp size={15} /></button>
                                    <button type="button" className="btn-ghost min-h-8 px-1.5" aria-label="پایین" disabled={i === list.length - 1} onClick={() => setList(moved(list, i, 1))}><ArrowDown size={15} /></button>
                                    <button type="button" className="btn-ghost min-h-8 px-1.5" aria-label={`برداشتن ${c?.title ?? code}`} onClick={() => setList(list.filter((x) => x !== code))}><X size={15} /></button>
                                </div>
                                {c && <p className="mt-1 leading-6 text-muted">{named(c.body, contract.fields)}</p>}
                            </li>
                        );
                    })}
                </ol>
            ) : (
                <p className="text-[13px] text-muted">هنوز بندی انتخاب نشده است.</p>
            )}
            <div className="grid gap-2">
                <span className="text-[13px] font-medium">افزودن از کتابخانه</span>
                {left.length ? (
                    <div className="flex flex-wrap gap-1.5">
                        {left.map((c) => <button key={c.code} type="button" className="rounded-full border border-line px-2.5 py-1 text-[12px] hover:bg-canvas" onClick={() => setList([...list, c.code])}><Plus size={12} className="inline" /> {c.title}</button>)}
                    </div>
                ) : (
                    <p className="text-[12px] text-muted">بند دیگری در کتابخانه نیست.</p>
                )}
                <div className="flex flex-wrap gap-3 text-[13px]">
                    {upper && upper.length > 0 && <button type="button" className="text-brand-700 hover:underline" onClick={() => setList([...new Set([...list, ...upper])])}><Copy size={14} className="inline" /> شروع از بندهای لایهٔ بالا</button>}
                    <Link href={route('settings.document_texts')} className="text-brand-700 hover:underline">نوشتن بند تازه در کتابخانهٔ بندها</Link>
                </div>
            </div>
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                <button type="button" className="btn-primary" disabled={busy} onClick={save}><Check size={16} />ذخیره</button>
            </div>
        </div>
    );
}

/** A clause's text with each field shown by name, «[نام بیمار]», for the preview. */
const named = (body: string, fields: Record<string, string>) => body.replace(/\{\{\s*([a-z][a-z0-9_.]*)\s*\}\}/g, (_, k: string) => `[${fields[k] ?? `پاسخ فرم ${k.replace(/^form\./, '')}`}]`);

/** A condition's words: the base ones by name, an extra or a level by its key. */
const conditionLabel = (c: string, base: Record<string, string>) => base[c] ?? (c.startsWith('extra:') ? `خدمت جانبی ${c.slice(6)}` : `سطح ${c.slice(6)}`);

/**
 * The clauses of the nearest switched-on layer above a place, to start a new list from: for a treatment its
 * category and each one above, for a category its parent and each one above. Null when only the clinic's
 * wording is above. Mirrors the server's order (contractLayers.ts `pickLayer`).
 */
export function upperClauses(layers: Layer[], kind: DocKind, chain: number[]): string[] | null {
    for (const id of chain) {
        const l = layers.find((x) => x.scope === 'category' && x.target_id === id && x.kind === kind && x.active && x.clauses.length);
        if (l) return l.clauses;
    }
    return null;
}
