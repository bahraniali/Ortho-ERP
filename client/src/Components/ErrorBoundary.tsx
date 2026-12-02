/**
 * The error boundary around each page: a screen that throws while drawing shows a way back instead of a blank page.
 * It shows no error text, which may hold a patient's data.
 */
import { Component, type ReactNode } from 'react';

/** A broken screen shows a way out instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode; full?: boolean }, { failed: boolean }> {
    override state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    override render() {
        if (!this.state.failed) return this.props.children;
        return (
            <div className={`flex flex-col items-center justify-center gap-3 p-8 text-center ${this.props.full ? 'min-h-screen' : 'min-h-[40vh]'}`} role="alert">
                <p className="font-semibold">این صفحه درست نمایش داده نشد.</p>
                <button type="button" className="btn-primary" onClick={() => window.location.reload()}>بارگذاری دوباره</button>
            </div>
        );
    }
}
