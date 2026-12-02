/**
 * «درمان‌ها»: the clinic's treatments as cards (decisions/0207, 0229; owner's ask 2026-11-03): the top-level
 * categories first; a category's card opens its sub-categories and treatments, and a treatment's card opens its
 * page. The place in the tree lives in the address (`#c-12`), so the phone's back button climbs one level and a
 * link lands on the same category. A top-level category carries the branch of dentistry; everything beneath it
 * shares that branch. The server checks every rule (depth, moves, empty before removal); this page only offers
 * the choices.
 * Onboarding (decisions/0301): a new treatment needs only its name (the server makes its code); each treatment not
 * yet ready gets a three-step card «قیمت، پزشک، انتشار» from the same readiness the treatment page reads; a
 * category's insurance, documents, path and fees are in its own menu, not on its card.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import type { SharedProps } from '@/types';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Disclosure, EmptyState, Field, Modal, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import AllowedDoctors, { type Allowed } from '@/Components/services/AllowedDoctors';
import CategorySelect, { type Category } from '@/Components/services/CategorySelect';
import { faNum, money } from '@/lib/format';
import { ask } from '@/lib/confirm';
import { ArrowRight, Check, ChevronLeft, FileText, FolderPlus, ListCheck, Package, Pencil, Plus, Search, Settings2, ShieldCheck, Stethoscope, Trash2, Wallet, Wand, Workflow } from '@/lib/icons';
import MaterialDefaults, { type KindChoice, type TargetKind } from '@/Components/services/MaterialDefaults';
import { CategoryFees, CategoryInsurance, CategoryProcess, type CategoryCover } from '@/Components/services/CategoryPopups';
import ContractLayerEditor, { DOC_LABELS, upperClauses, type ContractProps, type DocKind, type LayerTarget } from '@/Components/services/ContractLayerEditor';
import type { LayerFrom } from '@/Components/services/LayerSource';
import ReadinessTable, { readinessSummary, type ReadinessRow } from '@/Components/services/ReadinessTable';

interface Row { id: number; code: string; name: string; summary: string | null; is_active: boolean; published_no: number | null; has_draft: boolean; price: number | null; process: string | null; category_id: number | null }
interface BranchOption { value: string; label: string; color: string }

/** The category the address points at (`#c-12`), or null for the top level. */
const placeFromHash = (): number | null => {
    const m = /^#c-(\d+)$/.exec(window.location.hash);
    return m ? Number(m[1]) : null;
};

export default function ServicesIndex({ services, categories, branches, max_depth, doctors, category_doctors, category_materials, kind_choices, contract, category_cover, can_insure, processes, readiness }: { contract: ContractProps; /** «آمادگی درمان‌ها» (decisions/0241): a dot per section of each active treatment. */ readiness: ReadinessRow[]; category_cover: Record<number, CategoryCover[]>; can_insure: boolean; processes: Array<{ code: string; name: string }>; services: Row[]; categories: Category[]; branches: BranchOption[]; max_depth: number; category_materials: Record<number, TargetKind[]>; kind_choices: KindChoice[]; doctors: Array<{ id: number; name: string; color: string | null }>; category_doctors: Record<number, Record<number, Allowed>> }) {
    const [adding, setAdding] = useState<number | null | false>(false);
    const [categoryEdit, setCategoryEdit] = useState<{ category: Category | null; parent: number | null } | null>(null);
    const pageErrors = usePage().props.errors as Record<string, string>;
    const [doctorsOf, setDoctorsOf] = useState<Category | null>(null);
    const [materialsOf, setMaterialsOf] = useState<Category | null>(null);
    const [at, setAt] = useState<number | null>(placeFromHash);
    const [query, setQuery] = useState('');
    const [layerEdit, setLayerEdit] = useState<{ target: LayerTarget; kind: DocKind } | null>(null);
    const [insuranceOf, setInsuranceOf] = useState<Category | null>(null);
    const [processOf, setProcessOf] = useState<Category | null>(null);
    const [readinessOpen, setReadinessOpen] = useState(false);
    const [feesOf, setFeesOf] = useState<Category | null>(null);
    // No process here: the server starts the treatment with its category's default (decisions/0231); `copy_from`
    // instead starts the draft from another treatment's published definition (decisions/0241).
    const form = useForm({ name: '', summary: '', category_id: null as number | null, copy_from: null as number | null });
    const copySources = services.filter((s) => s.published_no);
    const colorOf = (branch: string) => branches.find((b) => b.value === branch)?.color ?? 'var(--color-line-strong)';
    const unplaced = services.filter((s) => !s.category_id || !categories.some((c) => c.id === s.category_id));
    // A removed or unknown category in the address falls back to the top level.
    const here = categories.find((c) => c.id === at) ?? null;

    // Each step down is a history entry (keeping Inertia's page state), so «back» climbs one level.
    useEffect(() => {
        const onPop = () => setAt(placeFromHash());
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);
    const go = (id: number | null) => {
        setAt(id);
        setQuery('');
        window.history.pushState(window.history.state, '', id === null ? window.location.pathname + window.location.search : `#c-${id}`);
        window.scrollTo({ top: 0 });
    };

    /** «درمان‌های آماده» (decisions/0189, 0226): general treatments and children's orthodontics as drafts, and the ready defaults. */
    const addGeneral = async () => {
        if (!(await ask('ترمیم، درمان ریشه، کشیدن دندان، جرم‌گیری و ارتودنسی کودکان به فهرست درمان‌ها اضافه شوند؟ هرکدام جلسه‌ها و مسیر آماده دارد، ولی تا قیمتش را نگذارید و منتشرش نکنید به بیماران پیشنهاد نمی‌شود. درمان‌هایی که از قبل دارید تغییری نمی‌کنند؛ فقط پرسش‌های خالی‌شان مقدار پیشنهادی می‌گیرد.', { ok: 'افزودن' }))) return;
        router.post(route('services.general_set'), {}, { preserveScroll: true });
    };
    const openAdd = (categoryId: number | null) => {
        form.reset();
        form.clearErrors();
        form.setData('category_id', categoryId ?? categories[0]?.id ?? null);
        setAdding(categoryId);
    };
    const remove = async (c: Category) => {
        if (!(await ask(`دستهٔ «${c.name}» حذف شود؟`, { ok: 'حذف', danger: true }))) return;
        router.delete(route('services.categories.destroy', c.id), { preserveScroll: true, onSuccess: () => here?.id === c.id && go(c.parent_id) });
    };

    /** The documents this place has its own switched-on layer for, as badges on its card. */
    const ownDocs = (scope: 'category' | 'service', id: number) => (['contract', 'consent'] as DocKind[]).filter((k) => contract.layers.some((l) => l.scope === scope && l.target_id === id && l.kind === k && l.active)).map((k) => `${DOC_LABELS[k]} اختصاصی`);
    const serviceCard = (s: Row, path?: string) => <ServiceCard key={s.id} s={s} path={path} own={ownDocs('service', s.id)} onDoc={(kind) => setLayerEdit({ target: { scope: 'service', id: s.id, name: s.name }, kind })} />;
    const kids = categories.filter((c) => c.parent_id === (here?.id ?? null));
    const items = here ? services.filter((s) => s.category_id === here.id) : [];
    const q = query.trim();
    const found = q ? services.filter((s) => s.name.includes(q) || s.code.includes(q.toLowerCase()) || (s.summary ?? '').includes(q)) : [];
    const pathOf = (s: Row) => categories.find((c) => c.id === s.category_id)?.path.join(' ← ') ?? 'بدون دسته';

    const categoryCard = (c: Category) => {
        const subCount = categories.filter((k) => k.parent_id === c.id).length;
        const empty = !subCount && !services.some((s) => s.category_id === c.id);
        return (
            <CategoryCard
                key={c.id}
                name={c.name}
                color={colorOf(c.branch)}
                counts={[subCount ? `${faNum(subCount)} زیردسته` : null, `${faNum(countUnder(c.id, categories, services))} درمان`]}
                onOpen={() => go(c.id)}
                own={ownDocs('category', c.id)}
                menu={[
                    { label: 'درمان تازه در این دسته', icon: <Plus size={16} />, onClick: () => openAdd(c.id) },
                    ...(c.depth < max_depth ? [{ label: 'زیردستهٔ تازه', icon: <FolderPlus size={16} />, onClick: () => setCategoryEdit({ category: null, parent: c.id }) }] : []),
                    { label: 'پزشکان این دسته', icon: <Stethoscope size={16} />, onClick: () => setDoctorsOf(c) },
                    ...(kind_choices.length ? [{ label: 'برند مواد این دسته', icon: <Package size={16} />, onClick: () => setMaterialsOf(c) }] : []),
                    // The category's own layers (decisions/0301): in its menu, so the card itself only opens the category.
                    { label: 'بیمهٔ این دسته', icon: <ShieldCheck size={16} />, onClick: () => setInsuranceOf(c) },
                    ...(['contract', 'consent'] as DocKind[]).map((kind) => ({ label: `${DOC_LABELS[kind]} این دسته`, icon: <FileText size={16} />, onClick: () => setLayerEdit({ target: { scope: 'category', id: c.id, name: c.name }, kind }) })),
                    { label: 'مسیر درمان پیش‌فرض', icon: <Workflow size={16} />, onClick: () => setProcessOf(c) },
                    { label: 'دستمزد این دسته', icon: <Wallet size={16} />, onClick: () => setFeesOf(c) },
                    { label: 'ویرایش دسته', icon: <Pencil size={16} />, onClick: () => setCategoryEdit({ category: c, parent: c.parent_id }) },
                    ...(empty ? [{ label: 'حذف دسته', icon: <Trash2 size={16} />, onClick: () => remove(c), danger: true }] : []),
                ]}
            />
        );
    };

    return (
        <AppLayout title="درمان‌ها">
            <PageHeader
                title="درمان‌ها"
                subtitle="درمان‌ها در دسته و زیردسته. هر درمان فرم، مدارک، قیمت، اقساط و مسیر درمان خودش را دارد و نسخه‌بندی می‌شود."
                actions={<>
                    <button type="button" className="btn-secondary" onClick={() => setCategoryEdit({ category: null, parent: here?.id ?? null })} disabled={!!here && here.depth >= max_depth}><FolderPlus size={18} />{here ? 'زیردستهٔ تازه' : 'دستهٔ تازه'}</button>
                    {!here && <button type="button" className="btn-secondary" onClick={addGeneral}><Wand size={18} />درمان‌های آماده</button>}
                    <button type="button" className="btn-primary" onClick={() => openAdd(here?.id ?? null)}><Plus size={18} />درمان جدید</button>
                </>}
            />
            {pageErrors.category && <p className="mb-3 rounded-xl bg-peach px-4 py-2 text-[13px] text-peach-ink" role="alert">{pageErrors.category}</p>}
            {!q && !here && <StartSteps rows={readiness} />}
            {readiness.length > 0 && (
                <div className="mb-4">
                    <Disclosure title="آمادگی درمان‌ها" summary={readinessSummary(readiness)} icon={<ListCheck size={18} />} open={readinessOpen} onToggle={() => setReadinessOpen((o) => !o)}>
                        <ReadinessTable rows={readiness} doctors={doctors} />
                    </Disclosure>
                </div>
            )}
            <div className="mb-4 flex flex-wrap items-center gap-2">
                {here && <button type="button" className="btn-ghost min-h-10 px-2" aria-label="یک سطح بالاتر" onClick={() => go(here.parent_id)}><ArrowRight size={18} /></button>}
                <nav aria-label="مسیر" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-[14px]">
                    <button type="button" className={here ? 'text-brand-700 hover:underline' : 'font-semibold'} onClick={() => go(null)}>همهٔ درمان‌ها</button>
                    {here && ancestors(here, categories).map((c) => (
                        <span key={c.id} className="flex items-center gap-1">
                            <ChevronLeft size={14} className="text-faint" aria-hidden />
                            {c.id === here.id ? <span className="font-semibold">{c.name}</span> : <button type="button" className="text-brand-700 hover:underline" onClick={() => go(c.id)}>{c.name}</button>}
                        </span>
                    ))}
                </nav>
                <label className="relative w-full sm:w-64">
                    <span className="sr-only">جستجوی درمان</span>
                    <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
                    <input className="input ps-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="جستجوی درمان" />
                </label>
            </div>
            {q ? (
                found.length ? <Grid>{found.map((s) => serviceCard(s, pathOf(s)))}</Grid> : <EmptyState title="درمانی با این نام نیست." />
            ) : !categories.length && !services.length ? (
                <EmptyState title="درمانی تعریف نشده است." />
            ) : (
                <>
                    {!here && (
                        <div className="card mb-4 flex flex-wrap items-center gap-3 p-4">
                            <div className="min-w-0 flex-1">
                                <p className="font-semibold">پیش‌فرض کلی مطب</p>
                                <p className="text-[13px] text-muted">قرارداد و رضایت‌نامهٔ هر درمانی که خودش یا دسته‌اش متن اختصاصی روشن ندارد.</p>
                            </div>
                            <CardButtons onDoc={(kind) => setLayerEdit({ target: { scope: 'clinic' }, kind })} />
                        </div>
                    )}
                    {kids.length > 0 && <Grid>{kids.map(categoryCard)}</Grid>}
                    {!here && unplaced.length > 0 && (
                        <section className="mt-6">
                            <h2 className="mb-2 font-semibold text-muted">بدون دسته</h2>
                            <Grid>{unplaced.map((s) => serviceCard(s))}</Grid>
                        </section>
                    )}
                    {here && (
                        <section className={kids.length ? 'mt-6' : ''}>
                            {kids.length > 0 && <h2 className="mb-2 font-semibold text-muted">درمان‌های این دسته</h2>}
                            {items.length ? <Grid>{items.map((s) => serviceCard(s))}</Grid> : !kids.length && <EmptyState title="این دسته هنوز خالی است." action={<button type="button" className="btn-primary" onClick={() => openAdd(here.id)}><Plus size={18} />درمان جدید</button>} />}
                        </section>
                    )}
                </>
            )}
            <Modal open={adding !== false} onClose={() => setAdding(false)} title="درمان جدید">
                <div className="grid gap-4">
                    <Field label="نام" error={form.errors.name}><input className="input" autoFocus value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="دسته" error={form.errors.category_id}><CategorySelect categories={categories} value={form.data.category_id} onChange={(v) => form.setData('category_id', v)} /></Field>
                    <Field label="توضیح کوتاه" error={form.errors.summary}><input className="input" value={form.data.summary} onChange={(e) => form.setData('summary', e.target.value)} /></Field>
                    {copySources.length > 0 && (
                        <Field label="کپی تنظیمات از…" error={(form.errors as Record<string, string>).copy_from} hint="از نسخهٔ منتشرشدهٔ آن درمان: قیمت و اقساط، پرسش‌ها، جلسه‌های عمومی، مسیر درمان، تیم، نامه‌ها، لابراتوار و مدارک. جلسه‌های اختصاصی آن درمان، قرارداد، بیمه و مواد کپی نمی‌شوند.">
                            <select className="input" value={form.data.copy_from ?? ''} onChange={(e) => form.setData('copy_from', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">— بدون کپی، از صفر —</option>
                                {copySources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                            </select>
                        </Field>
                    )}
                    {(form.errors as Record<string, string>).process && <p className="text-[13px] text-bad">{(form.errors as Record<string, string>).process}</p>}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('services.store'))}>ساخت</button>
                    </div>
                </div>
            </Modal>
            {doctorsOf && (
                <Modal open onClose={() => setDoctorsOf(null)} title={`پزشکان «${doctorsOf.name}»`}>
                    <p className="mb-3 text-[13px] text-muted">برای همهٔ درمان‌های این دسته و زیردسته‌هایش. «بخشی» یعنی پزشک فقط بعضی از آن‌ها را انجام می‌دهد.</p>
                    <AllowedDoctors doctors={doctors.map((d) => ({ ...d, allowed: category_doctors[doctorsOf.id]?.[d.id] ?? 'all' }))} url={(id) => route('services.categories.doctors', [doctorsOf.id, id])} />
                </Modal>
            )}
            {materialsOf && (
                <Modal open onClose={() => setMaterialsOf(null)} title={`مواد «${materialsOf.name}»`} wide>
                    <p className="mb-3 text-[13px] text-muted">برند پیش‌فرض هر نوع ماده برای همهٔ درمان‌های این دسته و زیردسته‌هایش، مگر درمانی که برند خودش را دارد.</p>
                    <MaterialDefaults rows={category_materials[materialsOf.id] ?? []} choices={kind_choices} target="category" targetId={materialsOf.id} />
                </Modal>
            )}
            {insuranceOf && <CategoryInsurance category={insuranceOf} covers={category_cover[insuranceOf.id] ?? []} categories={categories} canEdit={can_insure} onClose={() => setInsuranceOf(null)} />}
            {processOf && <CategoryProcess category={processOf} categories={categories} processes={processes} onClose={() => setProcessOf(null)} />}
            {feesOf && <CategoryFees category={feesOf} onClose={() => setFeesOf(null)} />}
            {layerEdit && (
                <ContractLayerEditor
                    target={layerEdit.target}
                    kind={layerEdit.kind}
                    contract={contract}
                    upper={layerEdit.target.scope === 'clinic' ? null : upperClauses(contract.layers, layerEdit.kind, chainAbove(layerEdit.target, categories, services))}
                    now={nowOf(layerEdit.target, layerEdit.kind, contract)}
                    onClose={() => setLayerEdit(null)}
                />
            )}
            {categoryEdit && <CategoryModal edit={categoryEdit} categories={categories} branches={branches} maxDepth={max_depth} onClose={() => setCategoryEdit(null)} />}
        </AppLayout>
    );
}

/** The cards' grid: one column on a phone, up to four on a wide screen. */
function Grid({ children }: { children: ReactNode }) {
    return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{children}</div>;
}

/** One action of a card's menu. */
interface MenuItem { label: string; icon: ReactNode; onClick: () => void; danger?: boolean }

/** A category's card: tapping it opens the category; its menu holds the category's own actions and settings. */
function CategoryCard({ name, color, counts, onOpen, menu, own }: { name: string; color: string; counts: Array<string | null>; onOpen: () => void; menu: MenuItem[]; own: string[] }) {
    return (
        // The branch's colour is the card's start edge; no overflow clipping, so the menu can hang below the card.
        <div className="card relative flex min-h-24 min-w-0 flex-col transition hover:border-brand-500" style={{ borderInlineStartWidth: 6, borderInlineStartColor: color }}>
            <div className="flex">
                <button type="button" className="flex min-w-0 flex-1 items-start p-4 pb-2 text-start" onClick={onOpen}>
                    <span className="min-w-0">
                        <span className="block truncate font-semibold">{name}</span>
                        <span className="mt-1 block text-[13px] text-muted">{counts.filter(Boolean).join(' · ')}</span>
                    </span>
                </button>
                <CardMenu label={`کارهای «${name}»`} items={menu} />
            </div>
            {own.length > 0 && <CardFooter own={own}>{null}</CardFooter>}
        </div>
    );
}

/** A card's bottom row: what the place has of its own, and the popup buttons. */
function CardFooter({ own, children }: { own: string[]; children: ReactNode }) {
    return (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 px-3 pb-3">
            {own.map((o) => <Badge key={o} tone="brand">{o}</Badge>)}
            <span className="ms-auto flex flex-wrap gap-0.5">{children}</span>
        </div>
    );
}

/**
 * A card's popup buttons (owner's ask 2026-11-03): insurance, contract, consent and path. A treatment's insurance
 * and path open its page (`insuranceHref`, `processHref`); the clinic's card has only the documents. A category's
 * are in its menu instead (decisions/0301).
 */
function CardButtons({ insuranceHref, onDoc, processHref }: { insuranceHref?: string; onDoc: (kind: DocKind) => void; processHref?: string }) {
    const cls = 'btn-ghost min-h-9 gap-1 px-1.5 text-[13px]';
    return (
        <>
            {insuranceHref && <Link href={insuranceHref} className={cls}><ShieldCheck size={15} />بیمه</Link>}
            {(['contract', 'consent'] as DocKind[]).map((k) => (
                <button key={k} type="button" className={cls} onClick={() => onDoc(k)}><FileText size={15} />{DOC_LABELS[k]}</button>
            ))}
            {processHref && <Link href={processHref} className={cls}><Workflow size={15} />مسیر درمان</Link>}
        </>
    );
}

/** The three steps every treatment takes before patients are offered it, and where on its page each is done. */
const STEPS: Array<{ label: string; hash: string; done: (r: ReadinessRow) => boolean }> = [
    { label: 'قیمت', hash: 'about', done: (r) => r.cells.price === 'ok' },
    { label: 'پزشک', hash: 'team', done: (r) => r.cells.doctors === 'ok' },
    { label: 'انتشار', hash: 'about', done: (r) => r.published },
];

/**
 * «شروع کار با درمان‌ها» (decisions/0301): each treatment not yet offered to patients, with its three steps
 * «قیمت، پزشک، انتشار» ticked from the server's readiness (the same rows as «آمادگی درمان‌ها»), each step a link
 * to the place on the treatment's page that does it. Only treatments missing one of the three show; other gaps
 * are the page's «کمبودها». Hidden when nothing is left to start.
 */
function StartSteps({ rows }: { rows: ReadinessRow[] }) {
    const todo = rows.filter((r) => STEPS.some((s) => !s.done(r)));
    if (!todo.length) return null;
    const shown = todo.slice(0, 6);
    return (
        <section className="card mb-4 p-4" aria-labelledby="start-steps">
            <h2 id="start-steps" className="font-semibold">آماده کردن درمان‌ها</h2>
            <p className="mt-1 text-[13px] text-muted">هر درمان با سه قدم به بیماران پیشنهاد می‌شود: قیمت بگذارید، پزشکش را مشخص کنید و منتشرش کنید.</p>
            <ul className="mt-3 divide-y divide-line">
                {shown.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                        <Link href={route('services.edit', r.id)} className="min-w-0 flex-1 basis-40 truncate font-medium hover:underline">{r.name}</Link>
                        <ol className="flex flex-wrap items-center gap-1.5 text-[13px]">
                            {STEPS.map((s, n) => (
                                <li key={s.label}>
                                    {s.done(r)
                                        ? <span className="inline-flex min-h-9 items-center gap-1 rounded-full bg-mint px-2.5 text-mint-ink"><Check size={14} aria-hidden />{s.label}<span className="sr-only"> انجام شده</span></span>
                                        : <Link href={`${route('services.edit', r.id)}#${s.hash}`} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line px-2.5 text-ink hover:border-brand-500">{faNum(n + 1)}. {s.label}</Link>}
                                </li>
                            ))}
                        </ol>
                    </li>
                ))}
            </ul>
            {todo.length > shown.length && <p className="mt-2 text-[13px] text-muted">و {faNum(todo.length - shown.length)} درمان دیگر؛ همه در «آمادگی درمان‌ها».</p>}
        </section>
    );
}

/** A card's menu: a short list under the button, closed by a tap outside or Escape. */
function CardMenu({ label, items }: { label: string; items: MenuItem[] }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent | KeyboardEvent) => {
            if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', close);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', close);
        };
    }, [open]);
    return (
        <div ref={box} className="relative shrink-0 p-1">
            <button type="button" className="btn-ghost min-h-10 px-2" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Settings2 size={18} /></button>
            {open && (
                <ul role="menu" className="card absolute end-1 top-11 z-20 w-56 py-1 shadow-float">
                    {items.map((m) => (
                        <li key={m.label} role="none">
                            <button type="button" role="menuitem" className={`flex min-h-11 w-full items-center gap-2 px-3 text-start text-[14px] hover:bg-canvas ${m.danger ? 'text-bad' : ''}`} onClick={() => { setOpen(false); m.onClick(); }}>
                                {m.icon}
                                {m.label}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * One treatment's card: its upper part opens its page, its footer holds the popup buttons. `path` names its
 * place when it is shown outside its category (search).
 */
function ServiceCard({ s, path, own, onDoc }: { s: Row; path?: string; own: string[]; onDoc: (kind: DocKind) => void }) {
    return (
        <div className="card flex min-h-24 min-w-0 flex-col transition hover:border-brand-500">
            <Link href={route('services.edit', s.id)} className="flex flex-col gap-2 p-4 pb-2">
                <div className="min-w-0">
                    <p className="font-medium">{s.name}</p>
                    {path && <p className="truncate text-[12px] text-faint">{path}</p>}
                    {s.summary && <p className="truncate text-[13px] text-muted">{s.summary}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] text-muted">{s.price ? money(s.price) : 'قیمت تعیین نشده'}</span>
                    {s.published_no ? <Badge tone="brand">نسخهٔ {faNum(s.published_no)}</Badge> : <Badge tone="warn">منتشرنشده</Badge>}
                    {s.published_no && s.has_draft ? <Badge tone="warn">تغییر منتشرنشده</Badge> : null}
                    {!s.is_active && <StatusDot tone="idle">در «درمان جدید» پیشنهاد نمی‌شود</StatusDot>}
                </div>
            </Link>
            <CardFooter own={own}><CardButtons insuranceHref={`${route('services.edit', s.id)}#insurance`} onDoc={onDoc} processHref={`${route('services.edit', s.id)}#path`} /></CardFooter>
        </div>
    );
}

/** The categories above a layer's place, nearest first: a treatment's category and up, a category's parent and up. */
function chainAbove(t: LayerTarget, categories: Category[], services: Row[]): number[] {
    if (t.scope === 'clinic') return [];
    let id = t.scope === 'service' ? services.find((s) => s.id === t.id)?.category_id ?? null : categories.find((c) => c.id === t.id)?.parent_id ?? null;
    const chain: number[] = [];
    for (; id !== null; id = categories.find((c) => c.id === id)?.parent_id ?? null) chain.push(id);
    return chain;
}

/** What prints now for a layer's place, as the layer the server picked. */
function nowOf(t: LayerTarget, kind: DocKind, contract: ContractProps): LayerFrom {
    if (t.scope === 'clinic') return { level: 'clinic' };
    return (t.scope === 'service' ? contract.now.service[t.id] : contract.now.category[t.id])?.[kind] ?? { level: 'clinic' };
}

/** A category and each one above it, from the top down, for the path bar. */
function ancestors(c: Category, categories: Category[]): Category[] {
    const chain: Category[] = [];
    for (let x: Category | undefined = c; x; x = categories.find((k) => k.id === x?.parent_id)) chain.unshift(x);
    return chain;
}

/** How many treatments sit anywhere under a category. */
function countUnder(id: number, categories: Category[], services: Row[]): number {
    const ids = new Set([id]);
    for (const c of categories) if (c.parent_id !== null && ids.has(c.parent_id)) ids.add(c.id);
    return services.filter((s) => s.category_id !== null && ids.has(s.category_id)).length;
}

/** Add or change a category: its name, where it sits, and (for a top-level one) its branch. */
function CategoryModal({ edit, categories, branches, maxDepth, onClose }: { edit: { category: Category | null; parent: number | null }; categories: Category[]; branches: BranchOption[]; maxDepth: number; onClose: () => void }) {
    const c = edit.category;
    // A new top category opens only in a branch the practice works in (decisions/0280); an existing one keeps its own.
    const active = usePage<SharedProps>().props.branches ?? [];
    const offered = branches.filter((b) => active.includes(b.value) || b.value === c?.branch);
    const form = useForm({ name: c?.name ?? '', parent_id: edit.parent, branch: c?.branch ?? offered[0]?.value ?? 'general' });
    // A category cannot move under itself or anything beneath it.
    const blocked = useMemo(() => {
        const ids = new Set<number>(c ? [c.id] : []);
        for (const k of categories) if (k.parent_id !== null && ids.has(k.parent_id)) ids.add(k.id);
        return ids;
    }, [c, categories]);
    const done = { preserveScroll: true, onSuccess: onClose };
    const submit = () => (c ? form.put(route('services.categories.update', c.id), done) : form.post(route('services.categories.store'), done));
    return (
        <Modal open onClose={onClose} title={c ? 'ویرایش دسته' : 'دستهٔ تازه'}>
            <div className="grid gap-4">
                <Field label="نام" error={form.errors.name}><input className="input" autoFocus value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} placeholder="مثلاً کامپوزیت" /></Field>
                <Field label="زیرِ" error={form.errors.parent_id}><CategorySelect categories={categories} value={form.data.parent_id} onChange={(v) => form.setData('parent_id', v)} allowTop exclude={blocked} maxDepth={maxDepth - 1} /></Field>
                {form.data.parent_id === null && (
                    <Field label="شاخهٔ درمان" error={form.errors.branch} hint="رنگ تب درمان در پرونده، نامهٔ ارجاع و فیلتر تقویم از شاخه می‌آید.">
                        <select className="input" value={form.data.branch} onChange={(e) => form.setData('branch', e.target.value)}>
                            {offered.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                        </select>
                    </Field>
                )}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
