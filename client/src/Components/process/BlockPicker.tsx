/**
 * Picks a ready-made block and fills its few blanks (decisions/0167). The block goes on the arrow
 * the clinic tapped; the caller inserts it.
 */
import { useState } from 'react';
import { ChoiceCards, Field, Modal, NumberInput } from '@/Components/ui';
import { BLOCK_MENU, type BlockKind, type BlockSpec } from './blocks';
import type { Vocab } from './types';

/** The ready-made block picker for a diagram arrow. */
export default function BlockPicker({ vocab, onPick, onClose }: { vocab: Vocab; onPick: (spec: BlockSpec) => void; onClose: () => void }) {
    const [kind, setKind] = useState<BlockKind>('follow_up');
    const [doc, setDoc] = useState('opg');
    const [signDoc, setSignDoc] = useState('consent' in vocab.document_kinds ? 'consent' : Object.keys(vocab.document_kinds)[0]);
    const [every, setEvery] = useState(7);
    const [times, setTimes] = useState(3);
    const [monthly, setMonthly] = useState(30);
    const [treatment, setTreatment] = useState('');
    const [role, setRole] = useState('reception');
    const docs = Object.entries(vocab.document_kinds).map(([value, label]) => ({ value, label }));
    const spec = (): BlockSpec | null => {
        switch (kind) {
            case 'follow_up':
                return { kind, doc, docLabel: vocab.document_kinds[doc] ?? doc, every_days: every, max_times: times, role };
            case 'sign_document':
                return { kind, doc: signDoc, docLabel: vocab.document_kinds[signDoc] ?? signDoc, role };
            case 'prerequisite_referral':
                return treatment.trim() ? { kind, treatment: treatment.trim(), every_days: monthly, role } : null;
            case 'deposit':
                return { kind, role };
            default:
                return null;
        }
    };
    const ready = spec();
    return (
        <Modal open onClose={onClose} title="بلوک آماده" wide>
            <div className="grid gap-4">
                <ChoiceCards columns={2} value={kind} onChange={setKind} options={BLOCK_MENU.map((b) => ({ value: b.kind, label: b.label, hint: b.hint }))} />
                {kind === 'follow_up' && (
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Field label="کدام مدرک" className="sm:col-span-3"><select className="input" value={doc} onChange={(e) => setDoc(e.target.value)}>{docs.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></Field>
                        <Field label="هر چند روز"><NumberInput className="input" value={every} onChange={(e) => setEvery(Math.max(1, Number(e.target.value || 1)))} /></Field>
                        <Field label="حداکثر چند تماس"><NumberInput className="input" value={times} onChange={(e) => setTimes(Math.max(1, Math.min(10, Number(e.target.value || 1))))} /></Field>
                    </div>
                )}
                {kind === 'sign_document' && (
                    <Field label="کدام سند"><select className="input" value={signDoc} onChange={(e) => setSignDoc(e.target.value)}>{docs.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></Field>
                )}
                {kind === 'prerequisite_referral' && (
                    <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
                        <Field label="درمان پیش‌نیاز"><input className="input" value={treatment} placeholder="مثلاً جرم‌گیری یا ترمیم" onChange={(e) => setTreatment(e.target.value)} /></Field>
                        <Field label="پیگیری هر چند روز"><NumberInput className="input" value={monthly} onChange={(e) => setMonthly(Math.max(1, Number(e.target.value || 1)))} /></Field>
                    </div>
                )}
                <Field label="کار چه کسی است"><ChoiceCards size="sm" value={role} onChange={setRole} options={Object.entries(vocab.roles).map(([value, label]) => ({ value, label }))} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={!ready} onClick={() => { if (ready) { onPick(ready); onClose(); } }}>افزودن به مسیر</button>
                </div>
            </div>
        </Modal>
    );
}
