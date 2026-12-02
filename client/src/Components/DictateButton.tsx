/**
 * «دیکته» (phase 11.6, decisions/0121): a microphone button that turns Persian speech into text and
 * appends it to a note, through the browser's own speech recognition (Web Speech API, fa-IR).
 *
 * Rules: shown only when the clinic switched dictation on (policy `clinical.voice_dictation`, off by
 * default, because the browser sends the sound to its speech service) and the browser offers it;
 * only final phrases are added, each after what is already written; the person edits the text after.
 * Never: record or keep the sound in this app, or send it to the clinic's server.
 */
import { useEffect, useRef, useState } from 'react';
import { Microphone } from '@/lib/icons';

/** The part of the Web Speech API used here (not in TypeScript's DOM types). */
interface Recognition {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onend: (() => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    start(): void;
    stop(): void;
}
type RecognitionClass = new () => Recognition;

const recognitionClass = (): RecognitionClass | undefined => {
    const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** True when this browser can dictate. */
export const canDictate = () => typeof window !== 'undefined' && !!recognitionClass();

/** Join dictated words after the text already there, with one space. */
export const appendDictated = (text: string, said: string) => [text.trimEnd(), said.trim()].filter(Boolean).join(' ');

export default function DictateButton({ value, onChange }: { value: string; onChange: (text: string) => void }) {
    const [listening, setListening] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const engine = useRef<Recognition | null>(null);
    // Recognition answers arrive later; they must add to the text as it is then, not as it was.
    const latest = useRef(value);
    latest.current = value;
    useEffect(() => () => engine.current?.stop(), []);
    if (!canDictate()) return null;
    const toggle = () => {
        if (listening) return engine.current?.stop();
        const Recognition = recognitionClass()!;
        const r = new Recognition();
        r.lang = 'fa-IR';
        r.continuous = true;
        r.interimResults = false;
        r.onresult = (e) => {
            for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onChange(appendDictated(latest.current, e.results[i][0].transcript));
        };
        r.onerror = (e) => setProblem(e.error === 'not-allowed' ? 'اجازهٔ میکروفون داده نشده است.' : 'دیکته قطع شد؛ دوباره بزنید.');
        r.onend = () => setListening(false);
        engine.current = r;
        setProblem(null);
        r.start();
        setListening(true);
    };
    return (
        <span className="inline-flex items-center gap-2 text-[12px]">
            <button type="button" className={`btn-ghost min-h-9 ${listening ? 'text-bad' : ''}`} aria-pressed={listening} onClick={toggle}>
                <Microphone size={16} />{listening ? 'در حال شنیدن… (توقف)' : 'دیکته'}
            </button>
            {problem && <span className="text-bad">{problem}</span>}
        </span>
    );
}
