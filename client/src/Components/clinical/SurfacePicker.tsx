/**
 * Each tooth's surfaces as a five-part tooth, tapped part by part (owner's ask 2026-11-01: «انتخاب
 * نماهای مختلف دندان مثل اکلوزال», one set per tooth, decisions/0129). The value is the server's shape,
 * `"16:MO"` per tooth, letters in the order dentists write them.
 *
 * Drawn as the doctor faces the patient, like the arch: mesial toward the midline (right of the box
 * for the patient's right side, left for the left side), buccal toward the lips (top for upper teeth,
 * bottom for lower ones). The middle is occlusal, or incisal on front teeth.
 * Never: names a tooth that is not in `teeth`.
 */

type Letter = 'M' | 'O' | 'D' | 'B' | 'L';

const NAMES: Record<Letter, string> = { M: 'مزیال', O: 'اکلوزال', D: 'دیستال', B: 'باکال', L: 'لینگوال' };

/** The same order as the server's `orderSurfaces` (domain/clinical/catalogue.ts). */
function ordered(letters: Set<string>): string {
    const path = letters.has('M') ? ['M', 'O', 'D'] : ['D', 'O'];
    return [...path, 'B', 'L'].filter((l) => letters.has(l)).join('');
}

/** Tokens by tooth: `{16: 'MO'}`. */
function byTooth(value: string[]): Map<number, string> {
    return new Map(value.map((v) => v.split(':')).filter((p) => p.length === 2).map(([t, l]) => [Number(t), l.toUpperCase()]));
}

/**
 * Inputs: the action's `teeth`, the current `value` and `onChange` with the new tokens; `readOnly`
 * only shows them. No side effects.
 */
export default function SurfacePicker({ teeth, value, onChange, readOnly = false, label }: { teeth: number[]; value: string[]; onChange: (v: string[]) => void; readOnly?: boolean; label: string }) {
    if (!teeth.length) return <p className="text-[12px] text-faint">اول دندان‌ها را روی قوس انتخاب کنید.</p>;
    const current = byTooth(value);
    const toggle = (tooth: number, letter: Letter) => {
        const letters = new Set((current.get(tooth) ?? '').split('').filter(Boolean));
        if (letters.has(letter)) letters.delete(letter);
        else letters.add(letter);
        const next = new Map(current);
        const text = ordered(letters);
        if (text) next.set(tooth, text);
        else next.delete(tooth);
        onChange(teeth.filter((t) => next.has(t)).map((t) => `${t}:${next.get(t)}`));
    };
    return (
        <div className="flex flex-wrap gap-3" role="group" aria-label={label}>
            {teeth.map((t) => <ToothSurfaces key={t} tooth={t} chosen={current.get(t) ?? ''} onTap={readOnly ? undefined : (l) => toggle(t, l)} />)}
        </div>
    );
}

/** One tooth's five parts in a 60×60 box: four trapezoids round a middle square. */
function ToothSurfaces({ tooth, chosen, onTap }: { tooth: number; chosen: string; onTap?: (l: Letter) => void }) {
    const quadrant = Math.floor(tooth / 10);
    const upper = [1, 2, 5, 6].includes(quadrant);
    const patientRight = [1, 4, 5, 8].includes(quadrant);
    const front = tooth % 10 <= 3;
    const parts: Array<{ letter: Letter; points: string; tx: number; ty: number }> = [
        { letter: upper ? 'B' : 'L', points: '0,0 60,0 42,18 18,18', tx: 30, ty: 11 },
        { letter: upper ? 'L' : 'B', points: '0,60 60,60 42,42 18,42', tx: 30, ty: 53 },
        { letter: patientRight ? 'D' : 'M', points: '0,0 18,18 18,42 0,60', tx: 8, ty: 32 },
        { letter: patientRight ? 'M' : 'D', points: '60,0 42,18 42,42 60,60', tx: 52, ty: 32 },
        { letter: 'O', points: '18,18 42,18 42,42 18,42', tx: 30, ty: 32 },
    ];
    const name = (l: Letter) => (l === 'O' && front ? 'اینسیزال' : NAMES[l]);
    return (
        <figure className="grid justify-items-center gap-1">
            <svg viewBox="0 0 60 60" className="h-20 w-20">
                {parts.map((p) => {
                    const on = chosen.includes(p.letter);
                    return (
                        <g key={p.letter} role={onTap ? 'checkbox' : undefined} aria-checked={onTap ? on : undefined} aria-label={`${name(p.letter)} دندان ${tooth}`} tabIndex={onTap ? 0 : undefined}
                            onClick={() => onTap?.(p.letter)} onKeyDown={(e) => { if (onTap && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onTap(p.letter); } }}
                            className={onTap ? 'cursor-pointer outline-none focus-visible:opacity-80' : undefined}>
                            <title>{name(p.letter)}</title>
                            <polygon points={p.points} fill={on ? '#7c3aed' : '#f8fafc'} stroke="#94a3b8" strokeWidth="1" />
                            <text x={p.tx} y={p.ty} textAnchor="middle" dominantBaseline="middle" fontSize="9" fill={on ? '#fff' : '#64748b'} className="pointer-events-none">{p.letter}</text>
                        </g>
                    );
                })}
            </svg>
            <figcaption className="text-[12px] tabular-nums text-muted">{toothLabel(tooth, chosen)}</figcaption>
        </figure>
    );
}

function toothLabel(tooth: number, chosen: string): string {
    return chosen ? `${tooth} · ${chosen}` : String(tooth);
}
