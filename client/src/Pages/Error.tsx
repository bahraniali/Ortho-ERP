/**
 * The error page for 403, 404, 419 and server errors: a plain sentence for the status and a way back.
 * It shows the server's message only when the server chose to send one.
 */
import { Head, Link } from '@inertiajs/react';

const TEXT: Record<number, string> = { 403: 'دسترسی به این بخش برای نقش شما باز نیست.', 404: 'این صفحه پیدا نشد.', 419: 'نشست شما منقضی شد.', 500: 'خطایی پیش آمد. دوباره تلاش کنید.' };

export default function Error({ status, message }: { status: number; message?: string | null }) {
    return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
            <Head title={String(status)} />
            <p className="text-display text-faint">{status}</p>
            <p className="font-semibold">{message ?? TEXT[status] ?? TEXT[500]}</p>
            <Link href="/" className="btn-primary">بازگشت به خانه</Link>
        </div>
    );
}
