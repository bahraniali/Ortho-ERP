/**
 * An in-app yes/no question in place of the browser's confirm(), which shows the site address,
 * left-to-right buttons and the phone's own styling. Resolves true only on the confirm button.
 */
import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Modal } from '@/Components/ui';

/** Ask a yes/no question in the app's own dialog. */
export function ask(message: string, opts: { ok?: string; danger?: boolean } = {}): Promise<boolean> {
    return new Promise((resolve) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root: Root = createRoot(host);
        const done = (answer: boolean) => {
            resolve(answer);
            root.unmount();
            host.remove();
        };
        root.render(<Question message={message} ok={opts.ok ?? 'بله'} danger={opts.danger ?? /حذف|دور ریخته|برداشته/.test(message)} onAnswer={done} />);
    });
}

function Question({ message, ok, danger, onAnswer }: { message: string; ok: string; danger: boolean; onAnswer: (yes: boolean) => void }) {
    const [open, setOpen] = useState(true);
    const answer = (yes: boolean) => {
        setOpen(false);
        onAnswer(yes);
    };
    return (
        <Modal open={open} onClose={() => answer(false)} title="تأیید">
            <p className="leading-7">{message}</p>
            <div className="mt-5 flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={() => answer(false)}>انصراف</button>
                <button type="button" autoFocus className={danger ? 'btn-danger' : 'btn-primary'} onClick={() => answer(true)}>{ok}</button>
            </div>
        </Modal>
    );
}
