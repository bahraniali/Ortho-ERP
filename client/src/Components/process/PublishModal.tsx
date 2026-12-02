/** Publishing a process: the confirmation that shows what the new version touches before it is published. */
import { useEffect, useState } from 'react';
import { Modal } from '@/Components/ui';
import { postJson } from '@/lib/http';
import { faNum } from '@/lib/format';
import { AlertTriangle } from '@/lib/icons';
import type { Graph } from './types';

interface Impact { running: number; started_last_30_days: number; on_removed_stages: Array<{ label: string; count: number }> }

/**
 * The publish confirmation with what the new version touches (decisions/0169): treatments already
 * running stay on their version; the new one meets the next treatments, about as many as started in
 * the last 30 days; treatments on a removed stage are named, since moving them later needs a stage.
 */
export default function PublishModal({ processId, graph, busy, onConfirm, onClose }: { processId: number; graph: Graph; busy: boolean; onConfirm: () => void; onClose: () => void }) {
    const [impact, setImpact] = useState<Impact | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        postJson<Impact>(route('processes.impact', processId), { graph }).then(setImpact, (e) => setError(e instanceof Error ? e.message : 'خطا'));
        // The graph is read once, when the dialog opens.
    }, [processId]);
    return (
        <Modal open onClose={onClose} title="ذخیرهٔ نسخهٔ تازه">
            <div className="grid gap-3 text-[14px] leading-7">
                {error && <p className="text-bad" role="alert">{error} ابتدا ایرادهای مسیر درمان را برطرف کنید.</p>}
                {!impact && !error && <p className="text-muted">در حال بررسی…</p>}
                {impact && (
                    <>
                        <p>درمان‌هایی که از این به بعد شروع می‌شوند با این نسخه جلو می‌روند. در ۳۰ روز گذشته {faNum(impact.started_last_30_days)} درمان با این مسیر درمان شروع شد.</p>
                        <p>{impact.running ? `${faNum(impact.running)} درمان در حال درمان روی نسخهٔ خودشان می‌مانند تا وقتی خودتان منتقلشان کنید.` : 'هیچ درمانی الان با این مسیر درمان در حال درمان نیست.'}</p>
                        {impact.on_removed_stages.length > 0 && (
                            <div className="flex gap-2 rounded-xl bg-sun p-3 text-[13px]">
                                <AlertTriangle size={16} className="mt-1 shrink-0 text-warn" />
                                <span>این مرحله‌ها در نسخهٔ تازه نیستند؛ اگر درمان‌هایشان را منتقل کنید، باید برایشان مرحلهٔ تازه انتخاب کنید: {impact.on_removed_stages.map((s) => `«${s.label}» (${faNum(s.count)} درمان)`).join('، ')}.</span>
                            </div>
                        )}
                    </>
                )}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy || !!error || !impact} onClick={onConfirm}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
