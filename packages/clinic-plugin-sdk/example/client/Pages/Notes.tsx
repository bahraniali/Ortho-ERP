/**
 * The sample plugin's page (decisions/0373), rendered as `plugins/sample_notes/Notes`. In a plugin built into the app
 * it lives in client/src/plugins/<key>/Pages/ and may use the app's primitives (`@/Components/ui`); this copy uses
 * only React and Inertia so it reads on its own.
 */
import { useForm } from '@inertiajs/react';

interface Note {
    id: number;
    text: string;
    created_at: string;
}

/** The clinic's notes and, for someone who may add, the form. */
export default function Notes({ notes, canAdd }: { notes: Note[]; canAdd: boolean }) {
    const form = useForm({ text: '' });
    return (
        <main dir="rtl">
            <h1>یادداشت‌های نمونه</h1>
            {canAdd && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        form.post('/sample-notes', { onSuccess: () => form.reset() });
                    }}
                >
                    <textarea value={form.data.text} onChange={(e) => form.setData('text', e.target.value)} maxLength={500} />
                    {form.errors.text && <p role="alert">{form.errors.text}</p>}
                    <button type="submit" disabled={form.processing}>
                        ثبت
                    </button>
                </form>
            )}
            <ul>
                {notes.map((n) => (
                    <li key={n.id}>{n.text}</li>
                ))}
            </ul>
            {notes.length === 0 && <p>هنوز یادداشتی نیست.</p>}
        </main>
    );
}
