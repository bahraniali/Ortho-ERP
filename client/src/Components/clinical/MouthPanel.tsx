/**
 * «الان در دهان» (decisions/0060, reused on the patient page's treatment tab in phase 3.4,
 * decisions/0067): each jaw's wire, the elastic and the aligner set, read from the treatment's
 * signed and draft actions by domain/clinical/defaults.ts `mouthState`.
 * Never: compute the mouth here; the server is the one place that does.
 */
import { Card } from '@/Components/ui';
import { faNum } from '@/lib/format';
import type { ActionDef, DetailValue } from './types';

/** One wire: the catalogue's material and size codes. */
export interface WireStep { material: string; size: string }
/** The mouth now, as `mouthState` sends it. */
export interface Mouth { wire: { upper: WireStep | null; lower: WireStep | null }; elastic: Record<string, DetailValue> | null; aligner_set: number | null; slot: string | null }

/** «الان در دهان»: each jaw's wire, the elastic and the aligner set, by the treatment's recorded actions. */
export default function MouthPanel({ mouth, wire, elastic }: { mouth: Mouth; wire?: ActionDef; elastic?: ActionDef }) {
    const option = (def: ActionDef | undefined, field: string, value: unknown) => def?.fields.find((f) => f.key === field)?.options.find((o) => o.value === value)?.label ?? String(value ?? '');
    const wireWords = (w: WireStep | null) => (w ? `${option(wire, 'size', w.size)} ${option(wire, 'material', w.material)}` : '—');
    const rows: Array<[string, string]> = [
        ['سیم بالا', wireWords(mouth.wire.upper)],
        ['سیم پایین', wireWords(mouth.wire.lower)],
        ['الاستیک', mouth.elastic ? [option(elastic, 'pattern', mouth.elastic.pattern), mouth.elastic.side && option(elastic, 'side', mouth.elastic.side)].filter(Boolean).join('، ') : '—'],
    ];
    if (mouth.aligner_set !== null) rows.push(['الاینر', `ست ${faNum(mouth.aligner_set)}`]);
    return (
        <Card title="الان در دهان">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {rows.map(([k, v]) => (
                    <div key={k} className="rounded-xl bg-canvas px-3 py-2">
                        <dt className="text-[12px] text-muted">{k}</dt>
                        <dd className="font-semibold">{v}</dd>
                    </div>
                ))}
            </dl>
        </Card>
    );
}
