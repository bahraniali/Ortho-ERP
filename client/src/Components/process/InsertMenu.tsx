/**
 * What the «+» on a diagram arrow adds (decisions/0170): a plain stage, a yes/no question for a
 * person, or a ready-made block. The caller puts it on the arrow.
 */
import { useState } from 'react';
import { Field, Modal } from '@/Components/ui';
import { Blocks, Plus, Workflow } from '@/lib/icons';
import type { BlockSpec } from './blocks';
import BlockPicker from './BlockPicker';
import type { Vocab } from './types';

/** The menu behind the «+» on a diagram arrow. */
export default function InsertMenu({ vocab, onPick, onClose }: { vocab: Vocab; onPick: (spec: BlockSpec) => void; onClose: () => void }) {
    const [mode, setMode] = useState<'menu' | 'question' | 'block'>('menu');
    const [question, setQuestion] = useState('');
    const pick = (spec: BlockSpec) => {
        onPick(spec);
        onClose();
    };
    if (mode === 'block') return <BlockPicker vocab={vocab} onPick={onPick} onClose={onClose} />;
    return (
        <Modal open onClose={onClose} title="اینجا چه اضافه شود؟">
            {mode === 'menu' ? (
                <div className="grid gap-2">
                    <button type="button" className="btn-secondary min-h-12 justify-start" onClick={() => pick({ kind: 'step', role: 'reception' })}><Plus size={18} />مرحلهٔ تازه</button>
                    <button type="button" className="btn-secondary min-h-12 justify-start" onClick={() => setMode('question')}><Workflow size={18} />سؤال بله یا خیر</button>
                    <button type="button" className="btn-secondary min-h-12 justify-start" onClick={() => setMode('block')}><Blocks size={18} />بلوک آماده…</button>
                </div>
            ) : (
                <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (question.trim()) pick({ kind: 'yes_no', question: question.trim(), role: 'clinician' }); }}>
                    <Field label="سؤال" hint="هر دو پاسخ فعلاً به مرحلهٔ بعد می‌روند؛ مسیر «خیر» را بعد از افزودن عوض کنید.">
                        <input className="input" autoFocus maxLength={120} value={question} placeholder="مثلاً بهداشت دهان خوب است؟" onChange={(e) => setQuestion(e.target.value)} />
                    </Field>
                    <button type="submit" className="btn-primary justify-self-end" disabled={!question.trim()}>افزودن</button>
                </form>
            )}
        </Modal>
    );
}
