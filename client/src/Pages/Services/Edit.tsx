/**
 * A treatment's page (decisions/0208, reshaped by «جلسه‌های درمان», decisions/0296, and by decisions/0301 after the
 * review of 2026-11-09, and decisions/0316, owner's go 2026-11-12): everything about one treatment, said once, on one
 * page of two columns. Every treatment is one session list (decisions/0315).
 * - «مسیر درمان» (three quarters): the session cards, each holding its own settings (name, length, repeat, window,
 *   open actions, starting values, conditions before it, advice after it, its lab work, its booking); under them the
 *   treatment's own actions, its advice texts, its lab works and the folded «نمای مسیر» (the builder, for a
 *   «مسیر سفارشی»). No money in a session card.
 * - «قیمت و قرارداد» (one quarter): details, the base price, and one-line rows that open a sheet each: levels and
 *   instalments, insurance, doctors' fees, start (questions, conditions before the start, documents), consultation,
 *   doctors and team, letters with contract and consent, materials, plan order; then the versions.
 * - On a phone the two columns are two tabs.
 * Rules (decisions/0301): one save model. The definition is a draft that saves itself a moment after each change;
 * the fixed bottom bar says how many parts differ from what patients start on and holds the one «انتشار» (running
 * treatments stay on their version). The details save themselves too, outside the draft. Cards that write at once
 * carry «فوری» beside their title. Leaving with a change not yet saved asks first. One place per setting: the
 * doctor's default share lives in «دستمزد پزشکان», materials in «مواد مصرفی», a visit's name and length in its
 * session card, patient instructions in «توصیه‌ها»; elsewhere they are read with a link. «کمبودها» is the same
 * server check as «آمادگی درمان‌ها» (services/readiness.ts). Every older address (#visits, #process, #price,
 * #insurance, #advanced…) still opens the place that setting now lives. Never a code a person types.
 */
import { Link, router } from '@inertiajs/react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, Card, ChoiceCards, Disclosure, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { CHART_VIEW_LABELS, type ChartView } from '@/lib/chartView';
import { type ServiceField } from '@/Components/ServiceForm';
import { ask } from '@/lib/confirm';
import MoneyInput from '@/Components/MoneyInput';
import { faDate, faNum, money, moneyUnitLabel } from '@/lib/format';
import { AlertTriangle, Check, ChevronLeft, Pencil } from '@/lib/icons';
import ContractLayerEditor, { DOC_LABELS, upperClauses, type ContractProps, type DocKind } from '@/Components/services/ContractLayerEditor';
import TeamEditor, { type TeamRole } from '@/Components/services/TeamEditor';
import AllowedDoctors, { type DoctorAllowed } from '@/Components/services/AllowedDoctors';
import TypeEditor, { type TypeRow } from '@/Components/services/TypeEditor';
import CategorySelect, { type Category } from '@/Components/services/CategorySelect';
import type { LabOption } from '@/Components/labwork/types';
import CoverageEditor, { coverText, coverageFrom, type CoverageTarget, type CoverageTerms } from '@/Components/insurance/CoverageEditor';
import LayerSource from '@/Components/services/LayerSource';
import LevelInsurance, { type LevelTariff, type TariffInsurer } from '@/Components/insurance/LevelInsurance';
import MaterialDefaults, { type KindChoice, type TargetKind } from '@/Components/services/MaterialDefaults';
import OwnActions, { type ActionSources } from '@/Components/services/OwnActions';
import UsageRules, { type TreatmentUsageRules } from '@/Components/services/UsageRules';
import type { ActionDef } from '@/Components/clinical/types';
import StartQuestions from '@/Components/services/StartQuestions';
import LabWorks, { VisitLab, type TreatmentLab } from '@/Components/services/LabWorks';
import PriceItems, { DefaultShares, ItemMaterials, PlanFields, UnitPicker, type Installments, type PriceRefs, type Pricing } from '@/Components/services/PriceItems';
import { Instant, PublishBar } from '@/Components/services/SaveMode';
import { useAutosave, useLeaveGuard } from '@/Components/services/draftAutosave';
import SessionList, { isSaved, isVisit, placeLabWorks, type Session } from '@/Components/services/SessionList';
import TreatmentPath, { type TreatmentPathData } from '@/Components/services/TreatmentPath';
import TreatmentAdvice, { VisitAdvice, type TreatmentAdviceData } from '@/Components/advice/TreatmentAdvice';
import FeeRules from '@/Components/services/FeeRules';
import PlanOrder, { type OrderRule } from '@/Components/services/PlanOrder';
import ConditionList, { type ConditionsProps, type TreatmentConditions } from '@/Components/services/ConditionList';
import type { Gap, ReadinessRow } from '@/Components/services/ReadinessTable';
import ConsultationSettings, { type Consultation } from '@/Components/services/ConsultationSettings';

type FieldDef = ServiceField;
interface Definition {
    fields: FieldDef[];
    documents: Array<{ kind: string; required: boolean }>;
    pricing: Pricing;
    installments: Installments;
    /** The general visits a version listed before decisions/0296; kept as stored, no longer edited here. */
    appointment_types: string[];
    process: string;
    /** Legacy clause lists (decisions/0187), kept by old versions; the contract layers replaced them (decisions/0230). */
    contract?: { clauses: string[]; consent: string[] };
    team: TeamRole[];
    letters: string[];
    /** «کارهای لابراتواری این درمان» (decisions/0290). */
    lab: TreatmentLab;
    /** Retired (decisions/0241): catalogue codes of a version made before decisions/0288; kept as stored. */
    actions: string[];
    /** «کارهای درمانی این درمان» (decisions/0288): the treatment's own session actions; absent before the start-up copy. */
    own_actions?: ActionDef[];
    /** The sessions (decisions/0296); absent until the start-up move ran. The retired shape is never sent (decisions/0315). */
    sessions?: Session[];
    /** «ساختن مسیر از جلسه‌ها»: the next publish replaces a «مسیر سفارشی» with the sessions' own path. */
    rebuild_path?: boolean;
    /** «شرط‌ها» (decisions/0297): inherited defaults switched off and the treatment's own. */
    conditions?: TreatmentConditions;
    /** «ترتیب در طرح درمان» (decisions/0298): the treatments it comes after in a patient's plan. */
    order?: OrderRule[];
    /** «چارت دندان» (decisions/0322): the view the patient's chart opens on for this treatment; absent = «معمولی». */
    chart_view?: ChartView;
}

/** The treatment's details, outside the versioned definition and saved at once. */
interface Details { name: string; summary: string; category: string; category_id: number | null; is_active: boolean }

function plan(total: number, p: Installments) {
    const prepay = Math.round((total * p.prepay_percent) / 100);
    if (p.count === 0) return [{ label: 'پرداخت کامل', amount: total }];
    const each = Math.floor((total - prepay) / p.count);
    return [{ label: 'پیش‌پرداخت', amount: prepay }, ...Array.from({ length: p.count }, (_, i) => ({ label: `قسط ${faNum(i + 1)}`, amount: i === p.count - 1 ? total - prepay - each * (p.count - 1) : each }))];
}

/** The page's two columns (decisions/0316); on a phone they are two tabs. */
const PANES = [
    { key: 'path', label: 'مسیر درمان' },
    { key: 'side', label: 'قیمت و قرارداد' },
] as const;
type Pane = (typeof PANES)[number]['key'];

/** The cards of the «مسیر درمان» column an address scrolls to. */
const CARDS = {
    sessions: 'مسیر درمان',
    actions: 'کارهای درمانی این درمان',
    advice: 'توصیه‌ها',
    lab: 'کارهای لابراتواری',
    path: 'نمای مسیر',
} as const;
type CardKey = keyof typeof CARDS;

/** The side column's sheets: each opens over the page with its whole editor, so the column stays a summary. */
const SHEETS = {
    price: 'قیمت، سطح‌ها و اقساط',
    insurance: 'بیمه',
    fees: 'دستمزد پزشکان',
    start: 'شروع درمان',
    consult: 'مشاوره',
    team: 'پزشکان و تیم',
    letters: 'نامه، قرارداد و رضایت‌نامه',
    materials: 'مواد مصرفی',
    order: 'ترتیب در طرح درمان',
} as const;
type Sheet = keyof typeof SHEETS;

/**
 * Every address the page had before decisions/0316 (its tabs, the «پیشرفته» sections, readiness's `at`, the tabs
 * before decisions/0296), so bookmarks, other pages' links and «کمبودها» still land where that setting now is.
 */
const OLD_PLACES: Record<string, string> = {
    about: 'price', publish: 'sessions', visits: 'sessions', booking: 'sessions', conditions: 'start', documents: 'start',
    process: 'path', advanced: 'path',
};

/** Where an address opens: a column, a card in it to scroll to, or a sheet over the side column. */
interface Place { pane: Pane; card: CardKey | null; sheet: Sheet | null }
function placeOf(hash: string): Place | null {
    const key = OLD_PLACES[hash] ?? hash;
    if (key in SHEETS) return { pane: 'side', card: null, sheet: key as Sheet };
    if (key in CARDS) return { pane: 'path', card: key as CardKey, sheet: null };
    if (key === 'side' || key === 'path') return { pane: key, card: null, sheet: null };
    return null;
}
const placeLabel = (p: Place) => (p.sheet ? `قیمت و قرارداد › ${SHEETS[p.sheet]}` : p.card ? CARDS[p.card] : PANES.find((x) => x.key === p.pane)!.label);
const addressOf = (p: Place) => p.sheet ?? p.card ?? p.pane;

/** One insurer on «بیمه»: its cover of this treatment (and the row it comes from) and the split of the list price. */
interface TreatmentCover {
    insurer: { id: number; name: string };
    coverage: { terms: CoverageTerms; from: { id: number; target: CoverageTarget; target_id: number } } | null;
    split: { insurer: number; franchise: number; remainder: number; waived: number };
}

/** Which address fixes a draft error, by the error's field. */
const placeOfError = (key: string): string => {
    const field = key.replace(/^definition\./, '');
    const at = (
        [
            [/^(pricing|installments)/, 'price'],
            [/^(fields|conditions|documents)/, 'start'],
            [/^sessions/, 'sessions'],
            [/^(own_actions|appointment_types|session_templates|visit_actions)/, 'actions'],
            [/^team/, 'team'],
            [/^process/, 'path'],
            [/^(contract|letters)/, 'letters'],
            [/^lab/, 'lab'],
            [/^order/, 'order'],
        ] as Array<[RegExp, string]>
    ).find(([re]) => re.test(field));
    return at?.[1] ?? 'sessions';
};

/** The level a new offer starts on, as the server picks it (domain/services/pricing.ts `defaultLevel`). */
const defaultLevel = (p: Pricing) => p.levels.find((l) => l.key === p.default_level) ?? p.levels[0];

const FIRST_PLACE: Place = { pane: 'path', card: null, sheet: null };

/**
 * The place an address opened last: the hash, else this browser tab's memory. A sheet is reopened only from the
 * hash (a link or «کمبودها» that asked for it), never from memory, so a reload does not cover the page.
 */
function initialPlace(key: string): Place {
    const fromHash = placeOf(window.location.hash.slice(1));
    if (fromHash) return fromHash;
    try {
        const stored = placeOf(sessionStorage.getItem(key) ?? '');
        return stored && !stored.sheet ? stored : FIRST_PLACE;
    } catch {
        return FIRST_PLACE;
    }
}

/** One line of «کمبودها»: a server gap or a draft error, with the address that fixes it. */
interface Problem { at: string; text: string }

export default function ServiceEdit({ plan_order_choices, conditions, path, path_mode, path_losses, treatment_advice, usage_rules, can_edit_usage, qty_modes, action_sources, action_field_types, level_tariffs, insurers, material_kinds, kind_choices, insurance, letter_templates, dental_labs, allowed_doctors, type_rows, resource_kinds, roles, owners, service, versions, definition, draft_errors: draftErrors, appointment_types, field_types, document_kinds, branches, categories, stock_items, actions, contract, process_stages, companions, specialties, readiness, changes, consultation }: {
    service: { id: number; code: string; name: string; summary: string | null; is_active: boolean; category: string; category_id: number | null };
    /** «مسیر درمان» (decisions/0241): the process's stages with type, duration, role, kit and instructions. */
    path: TreatmentPathData;
    /** Whether the path follows the sessions or was edited beyond them by hand («مسیر سفارشی», decisions/0296). */
    path_mode: 'generated' | 'custom';
    conditions: ConditionsProps;
    /** What rebuilding a hand-made path from the list would drop, by stage (decisions/0318); empty when nothing. */
    path_losses: StageLoss[];
    /** «توصیه‌ها» (decisions/0289): its advice, its link to the patient app and each session's advice after it; saved at once. */
    treatment_advice: TreatmentAdviceData;
    /** «ترتیب در طرح درمان» (decisions/0298): the other plan treatments; null when this one is never a plan row. */
    plan_order_choices: Array<{ code: string; name: string }> | null;
    /** Where «کارهای درمانی این درمان» copies an action from (decisions/0288); the field kinds. */
    action_sources: ActionSources;
    action_field_types: Record<string, string>;
    /** Each active insurer's cover of this treatment and the split of its list price (decisions/0212). */
    insurance: TreatmentCover[];
    /** Each insurer's tariff per price level, and the active insurers with their defaults (decisions/0223). */
    level_tariffs: LevelTariff[];
    insurers: TariffInsurer[];
    material_kinds: TargetKind[];
    kind_choices: KindChoice[];
    /** «کم شدن خودکار از انبار مواد» (decisions/0241): the kits of its types and the rules of its actions; edited with `inventory.manage`. */
    usage_rules: TreatmentUsageRules;
    can_edit_usage: boolean;
    qty_modes: Record<string, string>;
    /** The letters a treatment may suggest: templates switched on, not work letters (decisions/0211). */
    letter_templates: Array<{ code: string; name: string }>;
    /** The clinic's active dental labs with their price lists (decisions/0211). */
    dental_labs: LabOption[];
    /** Each doctor and whether they do this treatment (decisions/0210). */
    allowed_doctors: DoctorAllowed[];
    /** Every appointment type with its owner, and the type editor's choices (decisions/0209). */
    type_rows: TypeRow[];
    resource_kinds: Record<string, string>;
    roles: Record<string, string>;
    owners: Array<{ id: number; name: string }>;
    /** «درخت درمان» (decisions/0207); the treatment's branch follows its category. */
    categories: Category[];
    /** The branches of dentistry (domain/services/branches.ts); a treatment's tab takes its colour and section from it. */
    branches: Array<{ value: string; label: string; color: string }>;
    versions: Array<{ id: number; version_no: number; status: string; published_at: string | null }>;
    definition: Definition;
    /** What the stored draft still lacks (unknown visit, path…), checked on every load. */
    draft_errors: Record<string, string>;
    appointment_types: Array<{ code: string; name: string }>;
    field_types: Record<string, string>;
    document_kinds: Record<string, string>;
    stock_items: PriceRefs['stock_items'];
    /** The clinic's offered clinical actions; an extra service may be recorded by one. */
    actions: PriceRefs['actions'];
    /** The contract and consent layers (decisions/0230): this treatment's own, the library and what prints now. */
    contract: ContractProps;
    /** Each process's stages, for the care team's roles (decisions/0202). */
    process_stages: Record<string, Array<{ key: string; label: string }>>;
    /** The treatments a «جلسه از درمان دیگر» may start (decisions/0312). */
    companions: Array<{ code: string; name: string }>;
    specialties: Record<string, string>;
    /** «کمبودها» (decisions/0301): this treatment's row of «آمادگی درمان‌ها», the one readiness check. */
    readiness: ReadinessRow;
    /** «مشاوره» (decisions/0308): its own consultation (null: the clinic's defaults) and the kinds it may ask for. */
    consultation: { own: Consultation | null; kinds: Record<string, string> };
    /** The parts the saved draft changes against the published version; null when never published (decisions/0301). */
    changes: string[] | null;
}) {
    const branchOf = (id: number | null) => branches.find((b) => b.value === categories.find((c) => c.id === id)?.branch);
    const [d, setD] = useState<Definition>(definition);
    const set = useCallback((patch: Partial<Definition>) => setD((cur) => ({ ...cur, ...patch })), []);
    const draft = useAutosave(d, setD, { url: route('services.draft', service.id), payload: (v) => ({ definition: v }), savedOf: (p) => p.definition as Definition | undefined });
    const [meta, setMeta] = useState<Details>({ name: service.name, summary: service.summary ?? '', category: service.category, category_id: service.category_id, is_active: service.is_active });
    const details = useAutosave(meta, setMeta, { url: route('services.update', service.id), payload: (v) => ({ ...v }) });
    const [publishing, setPublishing] = useState(false);
    const [publishErrors, setPublishErrors] = useState<Record<string, string>>({});
    useLeaveGuard([draft.state, details.state].some((s) => s !== 'saved'));

    const errs: Record<string, string> = { ...draftErrors, ...draft.errors, ...publishErrors };
    const e = (k: string) => errs[k] ?? errs[`definition.${k}`];
    const shown = defaultLevel(d.pricing);
    const rows = useMemo(() => plan(shown?.amount ?? d.pricing.base, shown?.installments ?? d.installments), [shown, d.pricing.base, d.installments]);
    const [typeEditing, setTypeEditing] = useState<TypeRow | null>(null);
    const [coverEditing, setCoverEditing] = useState<TreatmentCover | null>(null);
    const [docEdit, setDocEdit] = useState<DocKind | null>(null);
    const sessions = d.sessions ?? [];
    // A companion, lab or staff row (decisions/0312, 0317) has no visit, actions or advice of this treatment.
    const visits = sessions.filter(isVisit);
    // The list places the lab works (decisions/0317): a row moved or removed moves its order with it.
    // A work removed (or the lab switched off) takes its rows with it, so no row names a work the treatment lacks.
    const setLab = (lab: TreatmentLab) => {
        const kept = sessions.filter((s) => !s.lab || (lab.enabled && lab.works.some((w) => w.key === s.lab!.work)));
        set({ lab: { ...lab, works: placeLabWorks(kept, lab.works) }, sessions: kept });
    };
    const setSessions = (list: Session[]) => set({ sessions: list, lab: { ...d.lab, works: placeLabWorks(list, d.lab.works) } });
    const moved = d.sessions !== undefined;
    const ownTypes = type_rows.filter((t) => t.service_id === service.id);
    const ownActions = d.own_actions ?? [];
    // Actions removed from the treatment leave every session's open list and starting values (decisions/0296).
    const setOwnActions = (list: ActionDef[]) => {
        const codes = new Set(list.map((a) => a.code));
        set({ own_actions: list, sessions: sessions.map((s) => ({ ...s, open: s.open ? s.open.filter((c) => codes.has(c)) : null, defaults: Object.fromEntries(Object.entries(s.defaults).filter(([c]) => codes.has(c))) })) });
    };
    const sessionNames = Object.fromEntries(visits.map((s) => [s.visit, s.name]));

    const placeKey = `service.${service.id}.tab`;
    const [place, setPlaceState] = useState<Place>(() => initialPlace(placeKey));
    const [pathShown, setPathShown] = useState(() => place.card === 'path');
    // The place lives in the address (a link like «#lab» opens it) and in this tab's session, so a reload without the
    // hash stays on the same column; a card's address scrolls to it, a sheet's opens it.
    const go = (at: string) => {
        const p = placeOf(at);
        if (!p) return;
        setPlaceState(p);
        if (p.card === 'path') setPathShown(true);
        window.history.replaceState(window.history.state, '', `#${addressOf(p)}`);
        if (p.card) window.setTimeout(() => document.getElementById(p.card!)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    };
    const closeSheet = () => go(place.pane);
    useEffect(() => {
        try {
            sessionStorage.setItem(placeKey, place.card ?? place.pane);
        } catch {
            /* storage blocked: the hash alone keeps it */
        }
    }, [placeKey, place]);

    const published = versions.find((v) => v.status === 'published');
    // «کمبودها»: the server's required gaps (the same as «آمادگی درمان‌ها») and every draft error, never cut short.
    const problems: Problem[] = [
        ...readiness.gaps.filter((g) => g.required).map((g) => ({ at: g.at, text: g.text })),
        ...Object.entries(errs).filter(([, v]) => !!v).map(([k, v]) => ({ at: placeOfError(k), text: v })),
    ];
    const notes = readiness.gaps.filter((g) => !g.required);
    const countOn = (pane: Pane) => problems.filter((p) => placeOf(p.at)?.pane === pane).length;
    const lacks = (sheet: Sheet) => problems.some((p) => placeOf(p.at)?.sheet === sheet);

    const docOf = (kind: string) => d.documents.find((x) => x.kind === kind);
    const toggleDoc = (kind: string, state: 'off' | 'optional' | 'required') =>
        set({ documents: state === 'off' ? d.documents.filter((x) => x.kind !== kind) : [...d.documents.filter((x) => x.kind !== kind), { kind, required: state === 'required' }] });

    const publish = async () => {
        if (!(await ask('این نسخه برای بیمارانی که از این به بعد شروع می‌کنند منتشر شود؟ درمان‌های در جریان روی نسخهٔ خودشان می‌مانند.', { ok: 'انتشار' }))) return;
        setPublishing(true);
        const saved = (await details.flush()) && (await draft.flush());
        if (!saved) {
            setPublishing(false);
            return;
        }
        router.post(route('services.publish', service.id), {}, {
            preserveScroll: true,
            preserveState: true,
            onSuccess: () => setPublishErrors({}),
            onError: (x) => setPublishErrors(x as Record<string, string>),
            onFinish: () => setPublishing(false),
        });
    };
    const notMoved = <p className="text-[13px] text-muted">جلسه‌های این نسخه هنوز ساخته نشده؛ پس از راه‌اندازی دوبارهٔ برنامه از ویزیت‌ها و مسیرش ساخته می‌شوند.</p>;
    const custom = path_mode === 'custom' && !d.rebuild_path;
    const startConditions = conditionCount(d.conditions, visits, START_PLACE);
    const sheetRow = (sheet: Sheet, summary: ReactNode) => <SideRow label={SHEETS[sheet]} summary={summary} lacking={lacks(sheet)} onOpen={() => go(sheet)} />;

    // The sheet over the side column (decisions/0316): the whole editor of one of its rows.
    const sheetBody: Record<Sheet, () => ReactNode> = {
        price: () => (
            <div className="grid gap-5">
                <div className="grid gap-3">
                    {d.pricing.levels.length === 0 && (<>
                        <UnitPicker value={d.pricing.unit ?? 'treatment'} onChange={(unit) => set({ pricing: { ...d.pricing, unit } })} error={e('pricing.unit')} />
                        <LevelInsurance serviceId={service.id} levelKey="" price={d.pricing.base} unit={d.pricing.unit} tariffs={level_tariffs} insurers={insurers} />
                    </>)}
                    <PlanFields value={d.installments} onChange={(p) => set({ installments: p })} />
                    {e('installments.spacing_days') && <p className="text-[12px] text-bad">{e('installments.spacing_days')}</p>}
                    {rows[0]?.amount > 0 && (
                        <div className="grid gap-1">
                            {shown && <p className="text-[12px] text-muted">نمونه برای سطح «{shown.label}»</p>}
                            <ul className="rounded-xl bg-canvas p-3 text-[13px]">
                                {rows.map((r, i) => <li key={i} className="flex justify-between"><span className="text-muted">{r.label}</span><span>{money(r.amount)}</span></li>)}
                            </ul>
                        </div>
                    )}
                </div>
                <div>
                    <h3 className="mb-2 font-medium">سطح‌های قیمت و خدمات جانبی</h3>
                    <PriceItems pricing={d.pricing} onChange={(p) => set({ pricing: p })} refs={{ stock_items, actions, appointment_types }} error={e} plan={d.installments} questions={d.fields.filter((f) => f.type === 'select' && f.options.length > 0)} onOpen={go}
                        levelExtra={(l) => <LevelInsurance serviceId={service.id} levelKey={l.key} price={l.amount} unit={l.unit} tariffs={level_tariffs} insurers={insurers} />} />
                </div>
            </div>
        ),
        insurance: () => (<>
            <p className="mb-3 text-[13px] text-muted"><Instant /> پوشش درصدی هر بیمه برای این درمان؛ اگر مخصوص این درمان نباشد، از دسته یا «همهٔ درمان‌ها» می‌آید. مثال‌ها با قیمت فهرست همین درمان است. تعرفهٔ بیمه برای هر سطح قیمت در «{SHEETS.price}»، زیر همان سطح است و بر این پوشش مقدم است.</p>
            {insurance.length ? (
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {insurance.map((c) => {
                        const own = c.coverage?.from.target === 'service';
                        return (
                            <li key={c.insurer.id} className="grid gap-1 px-3 py-3 text-[13px]">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-0 flex-1 font-medium">{c.insurer.name}</span>
                                    <LayerSource from={coverageFrom(c.coverage?.from, (id) => categories.find((x) => x.id === id)?.path.join(' ← ') ?? '—')} onOverride={() => setCoverEditing(c)} onReset={() => router.delete(route('settings.insurers.coverage.destroy', [c.insurer.id, c.coverage!.from.id]), { preserveScroll: true, preserveState: true })} />
                                    {own && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setCoverEditing(c)}><Pencil size={14} />ویرایش</button>}
                                </div>
                                <p className="text-muted">{c.coverage ? coverText(c.coverage.terms) : 'این بیمه این درمان را پوشش نمی‌دهد.'}</p>
                                {c.coverage?.terms.covered && (
                                    <p className="text-muted">بیمه {money(c.split.insurer)} · فرانشیز {money(c.split.franchise)} · مابقی بیمار {money(c.split.remainder)}{c.split.waived ? ` · تخفیف مطب ${money(c.split.waived)}` : ''}</p>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : <p className="text-[13px] text-muted">بیمهٔ فعالی ثبت نشده؛ در «بیمه‌ها» اضافه کنید.</p>}
        </>),
        fees: () => (
            <FeeRules place={{ target: 'service', id: service.id, name: service.name }} url={route('services.fees', service.id)}
                intro="سهم هر پزشک از پول این درمان؛ به‌جای قانون پایهٔ او به کار می‌رود. اگر مخصوص این درمان نباشد، از دسته یا قانون پایهٔ پزشک می‌آید. این جدول فوری ذخیره می‌شود و نسخهٔ تازه می‌گیرد. تقسیم بین نقش‌های تیم در «پزشکان و تیم» است."
                before={(
                    <div className="grid gap-2">
                        <h3 className="font-medium">سهم پیش‌فرض از قیمت</h3>
                        <p className="text-[13px] text-muted">برای پزشکی که قانون خودش را ندارد؛ با انتشار به کار می‌رود.</p>
                        <DefaultShares pricing={d.pricing} onChange={(p) => set({ pricing: p })} error={e} />
                    </div>
                )} />
        ),
        start: () => (
            <div className="grid gap-5">
                <StartQuestions fields={d.fields} levels={d.pricing.levels} fieldTypes={field_types} error={e} onFields={(fields) => set({ fields })} onLevels={(levels) => set({ pricing: { ...d.pricing, levels } })} works={d.lab.enabled ? d.lab.works : []} onWorks={(works) => set({ lab: { ...d.lab, works } })} />
                <div>
                    <h3 className="mb-2 font-medium">شرط‌های پیش از شروع</h3>
                    <ConditionList props={conditions} value={d.conditions} sessions={visits} documents={document_kinds} custom={custom} onChange={(c) => set({ conditions: c })} at={START_PLACE} />
                    <p className="mt-2 text-[12px] text-muted">شرط پیش از هر جلسهٔ دیگر در کارت همان جلسه در «مسیر درمان» است.</p>
                </div>
                <div>
                    <h3 className="mb-2 font-medium">مدارک لازم</h3>
                    <ul className="grid gap-2">
                        {Object.entries(document_kinds).map(([kind, label]) => {
                            const cur = docOf(kind);
                            return (
                                <li key={kind} className="flex flex-wrap items-center justify-between gap-2">
                                    <span>{label}</span>
                                    <div className="w-64 max-w-full"><ChoiceCards size="sm" columns={3} value={cur ? (cur.required ? 'required' : 'optional') : 'off'} onChange={(v) => toggleDoc(kind, v)} options={[{ value: 'off', label: 'نه' }, { value: 'optional', label: 'اختیاری' }, { value: 'required', label: 'لازم' }]} /></div>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            </div>
        ),
        consult: () => <ConsultationSettings serviceId={service.id} consultation={consultation.own} types={type_rows} kinds={consultation.kinds} />,
        team: () => (
            <div className="grid gap-5">
                <div>
                    <h3 className="mb-1 font-medium">پزشکان مجاز<Instant /></h3>
                    <p className="mb-3 text-[13px] text-muted">پزشکانی که نوبت‌های این درمان را می‌گیرند. همین در «پزشکان» هم دیده می‌شود.</p>
                    {ownTypes.length ? <AllowedDoctors doctors={allowed_doctors} url={(id) => route('services.doctors', [service.id, id])} /> : <p className="text-[13px] text-muted">جلسه‌های این درمان چند لحظه بعد از ساختن، با ذخیرهٔ خودکار، ساخته می‌شوند.</p>}
                </div>
                <div>
                    <h3 className="mb-1 font-medium">تیم درمان</h3>
                    <TeamEditor value={d.team ?? []} onChange={(team) => set({ team })} stages={process_stages[d.process] ?? []} specialties={specialties} error={e} />
                </div>
            </div>
        ),
        letters: () => (
            <div className="grid gap-5">
                <ContractRows contract={contract} serviceId={service.id} onEdit={setDocEdit} />
                <Field label="هنگام نوشتن نامه برای این درمان، این‌ها اول پیشنهاد می‌شوند" hint="نامه‌های درخواست کار (کشیدن، جراحی، ترمیم) از «درخواست کار» ساخته می‌شوند و اینجا نیستند. این انتخاب با انتشار به کار می‌رود." error={e('letters') ?? Object.entries(errs).find(([k]) => /^(definition\.)?letters\./.test(k))?.[1]}>
                    {letter_templates.length ? (
                        <ChoiceCards size="sm" multiple columns={2} value={d.letters ?? []} onChange={(v) => set({ letters: v })} options={letter_templates.map((t) => ({ value: t.code, label: t.name }))} />
                    ) : <p className="text-[13px] text-muted">الگوی نامهٔ روشنی نیست؛ در «الگوهای نامه» بسازید.</p>}
                </Field>
            </div>
        ),
        materials: () => (
            <div className="grid gap-5">
                <div>
                    <h3 className="mb-1 font-medium">مواد هر سطح قیمت</h3>
                    <p className="mb-3 text-[13px] text-muted">با امضای پزشک یک بار از انبار کم می‌شود؛ با انتشار به کار می‌رود.</p>
                    <ItemMaterials pricing={d.pricing} onChange={(p) => set({ pricing: p })} refs={{ stock_items, actions, appointment_types }} error={e} />
                </div>
                <div>
                    <h3 className="mb-1 font-medium">برند پیش‌فرض مواد<Instant /></h3>
                    <p className="mb-3 text-[13px] text-muted">این درمان «نوع ماده» مصرف می‌کند و برندش به این ترتیب انتخاب می‌شود: پیش‌فرض پزشک برای همین درمان، پیش‌فرض خود پزشک (در «انبار»)، پیش‌فرض این درمان یا دسته‌اش، پیش‌فرض مطب، و در آخر هر برندی که زودتر منقضی می‌شود. دستیار هنگام امضا می‌تواند برند دیگری بزند.</p>
                    <MaterialDefaults rows={material_kinds} choices={kind_choices} target="service" targetId={service.id} doctors={allowed_doctors.filter((x) => x.allowed !== 'no')} />
                </div>
                <div>
                    <h3 className="mb-1 font-medium">کیت جلسه‌ها و مواد هر کار<Instant /></h3>
                    <UsageRules rules={usage_rules} items={stock_items} qtyModes={qty_modes} canEdit={can_edit_usage} />
                </div>
            </div>
        ),
        order: () => <PlanOrder value={d.order ?? []} onChange={(order) => set({ order })} choices={plan_order_choices ?? []} error={e('order') ?? Object.entries(errs).find(([k]) => /^(definition\.)?order\./.test(k))?.[1]} />,
    };

    // One session's settings beyond the list's own (decisions/0316): conditions before it, advice after it, its lab
    // work and its booking. A «جلسه از درمان دیگر» has none of them (decisions/0312).
    const sessionExtra = (s: Session, i: number) => {
        if (!isVisit(s)) return null;
        const type = type_rows.find((t) => t.code === s.visit);
        const above = sessions[sessions.indexOf(s) - 1];
        return (
            <div className="grid gap-4 border-t border-line pt-4">
                {i > 0 && !custom && (
                    <SessionPart title="پیش از این جلسه">
                        <ConditionList props={conditions} value={d.conditions} sessions={visits} documents={document_kinds} custom={false} onChange={(c) => set({ conditions: c })} at={s.visit} />
                    </SessionPart>
                )}
                <SessionPart title="توصیه بعد از این جلسه" instant>
                    {isSaved(s) ? <VisitAdvice serviceId={service.id} visit={s.visit} advice={treatment_advice} /> : <p className="text-[13px] text-muted">جلسهٔ تازه است؛ چند لحظه بعد، با ذخیرهٔ خودکار، توصیه می‌گیرد.</p>}
                </SessionPart>
                {type && (above?.lab ? (
                    <SessionPart title="لابراتوار">
                        <p className="text-[13px] text-muted">{above.lab.wait ? `منتظر برگشت «${above.name}» می‌ماند` : `منتظر «${above.name}» نمی‌ماند`}؛ در کارت لابراتوار بالای این جلسه عوض می‌شود.</p>
                    </SessionPart>
                ) : type.needs_lab ? (
                    <SessionPart title="لابراتوار" instant>
                        <VisitLab type={type} />
                    </SessionPart>
                ) : null)}
                {type && type.service_id === service.id && (
                    <SessionPart title="نوبت‌دهی" instant>
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                            <span className="size-3 shrink-0 rounded-full" style={{ background: type.color ?? 'var(--color-line-strong)' }} aria-hidden />
                            <span className="min-w-0 flex-1 text-muted">{type.buffer_min ? `${faNum(type.buffer_min)} دقیقه آماده‌سازی` : 'بدون آماده‌سازی'}{type.resource_kind ? ` · ${resource_kinds[type.resource_kind] ?? ''}` : ''}{type.self_bookable ? ' · رزرو آنلاین' : ''}{type.is_active ? '' : ' · غیرفعال'}</span>
                            <button type="button" className="btn-secondary min-h-9" onClick={() => setTypeEditing(type)}><Pencil size={14} />رنگ، اتاق و رزرو آنلاین</button>
                        </div>
                    </SessionPart>
                )}
            </div>
        );
    };
    const sessionMarks = (s: Session) => {
        const n = conditionCount(d.conditions, visits, s.visit);
        const advised = (treatment_advice.visits[s.visit] ?? []).length;
        return <>{n > 0 && <Badge>{faNum(n)} شرط</Badge>}{advised > 0 && <Badge>{faNum(advised)} توصیه</Badge>}</>;
    };

    return (
        <AppLayout title={meta.name || service.name}>
            <PageHeader
                title={meta.name || service.name}
                subtitle={(
                    <span className="flex flex-wrap items-center gap-2">
                        {published ? <Badge tone="brand">نسخهٔ {faNum(published.version_no)}</Badge> : <Badge tone="warn">منتشرنشده</Badge>}
                        {path.process && <span className="text-[12px] text-muted">مسیر درمانش: نسخهٔ {faNum(path.process.version)}</span>}
                        {!meta.is_active && <Badge>در «درمان جدید» پیشنهاد نمی‌شود</Badge>}
                    </span>
                )}
            />
            <ServiceHealth problems={problems} notes={notes} onOpen={go} />
            {/* On a phone the two columns are two tabs (decisions/0316). */}
            <div className="mb-4 grid grid-cols-2 gap-2 lg:hidden" role="tablist" aria-label="بخش‌های درمان">
                {PANES.map((t) => {
                    const n = countOn(t.key);
                    return (
                        <button key={t.key} type="button" role="tab" aria-selected={place.pane === t.key} onClick={() => go(t.key)}
                            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-center text-[13px] leading-5 ${place.pane === t.key ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-surface text-ink hover:border-brand-300'}`}>
                            {t.label}
                            {n > 0 && <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-warn px-1.5 text-[12px] font-semibold text-white" aria-label={`${faNum(n)} کمبود`}>{faNum(n)}</span>}
                        </button>
                    );
                })}
            </div>
            <div className="grid gap-5 lg:grid-cols-4">
                <div className={`grid content-start gap-5 lg:col-span-3 ${place.pane === 'path' ? '' : 'max-lg:hidden'}`}>
                    {path_mode === 'custom' && moved && !d.rebuild_path && (
                        <p className="rounded-xl bg-sun px-4 py-3 text-[13px]">مسیر این درمان سفارشی است و از این فهرست پیروی نمی‌کند. <button type="button" className="text-brand-700 underline" onClick={() => go('path')}>نمای مسیر</button></p>
                    )}
                    <section id="sessions" className="scroll-mt-20">
                        <Card title="مسیر درمان">
                            {moved ? <SessionList sessions={sessions} companions={companions} works={d.lab.enabled ? d.lab.works : []} types={type_rows} actions={ownActions} error={e} onChange={setSessions} extra={sessionExtra} marks={sessionMarks} /> : notMoved}
                        </Card>
                    </section>
                    <section id="actions" className="scroll-mt-20">
                        <Card title="کارهای درمانی این درمان">
                            {d.own_actions
                                ? <OwnActions actions={ownActions} sources={action_sources} fieldTypes={action_field_types} error={e} onChange={setOwnActions} />
                                : <p className="text-[13px] text-muted">کارهای درمانی این نسخه هنوز از فهرست کارهای درمانی مطب خوانده می‌شود؛ پس از راه‌اندازی دوبارهٔ برنامه به این درمان منتقل می‌شوند.</p>}
                            <p className="mt-3 text-[13px] text-muted">کدام کار در کدام جلسه باز باشد در کارت همان جلسه است. مقدار آغازین هر فیلد برای همهٔ پزشکان: <Link href={route('clinical_preferences.clinic')} className="text-brand-700 hover:underline">پیش‌فرض‌های بالینی مطب</Link></p>
                        </Card>
                    </section>
                    <section id="advice" className="grid scroll-mt-20 gap-2">
                        <p className="text-[13px] text-muted"><Instant /> توصیه‌ها و پیوند اپ همین حالا ذخیره می‌شوند. آموزش بیمار فقط اینجا نوشته می‌شود؛ کدام توصیه بعد از کدام جلسه، در کارت همان جلسه.</p>
                        <TreatmentAdvice serviceId={service.id} advice={treatment_advice} visitNames={sessionNames} />
                    </section>
                    <section id="lab" className="scroll-mt-20">
                        <Card title="کارهای لابراتواری">
                            <LabWorks lab={d.lab} labs={dental_labs} fields={d.fields} actions={ownActions} visits={visits.map((s) => ({ code: s.visit, name: s.name }))} fieldTypes={action_field_types} error={e} onChange={setLab} />
                        </Card>
                    </section>
                    <Disclosure id="path" title={CARDS.path} summary={path_mode === 'custom' ? 'مسیر سفارشی' : 'از مرحله‌ها ساخته می‌شود'} open={pathShown} onToggle={() => setPathShown(!pathShown)}
                        badge={problems.some((p) => placeOf(p.at)?.card === 'path') ? <Badge tone="warn">کمبود</Badge> : null}>
                        <div className="grid gap-3">
                            {moved && (path_mode === 'generated'
                                ? <p className="text-[13px] text-muted">مسیر این درمان از «مسیر درمان» بالا ساخته می‌شود و با هر انتشار همراهش به‌روز می‌شود.</p>
                                : <CustomPath losses={path_losses} rebuild={!!d.rebuild_path} onRebuild={(v) => set({ rebuild_path: v || undefined })} />)}
                            <TreatmentPath path={path} processError={e('process')} />
                        </div>
                    </Disclosure>
                </div>
                <aside className={`grid content-start gap-5 ${place.pane === 'side' ? '' : 'max-lg:hidden'}`} aria-label="قیمت و قرارداد">
                    <Card title={<>مشخصات<Instant /></>}>
                        <div className="grid gap-3">
                            <Field label="نام" error={details.errors.name}><input className="input" value={meta.name} onChange={(ev) => setMeta({ ...meta, name: ev.target.value })} /></Field>
                            <Field label="توضیح کوتاه" error={details.errors.summary}><input className="input" value={meta.summary} onChange={(ev) => setMeta({ ...meta, summary: ev.target.value })} /></Field>
                            <Field label="دسته" error={details.errors.category_id} hint={`شاخه: ${branchOf(meta.category_id)?.label ?? '—'}. تب این درمان در پرونده رنگ و بخش ویژه‌اش را از شاخه می‌گیرد.`}>
                                <CategorySelect categories={categories} value={meta.category_id} onChange={(v) => setMeta({ ...meta, category_id: v })} />
                            </Field>
                            {/* «فعال» meant two things (the review of 2026-11-09): this switch only offers the treatment in «درمان جدید»; «منتشرنشده» is the version's state. */}
                            <Toggle checked={meta.is_active} onChange={(v) => setMeta({ ...meta, is_active: v })} label="در «درمان جدید» پیشنهاد شود" />
                        </div>
                    </Card>
                    <Card title="قیمت">
                        <div className="grid gap-3">
                            {d.pricing.levels.length === 0 ? (<>
                                <Field label={`قیمت پایه (${moneyUnitLabel()})`} error={e('pricing.base')}>
                                    <MoneyInput value={d.pricing.base} onChange={(v) => set({ pricing: { ...d.pricing, base: v } })} />
                                </Field>
                            </>) : (
                                <ul className="grid gap-1 text-[13px]">
                                    {d.pricing.levels.map((l) => <li key={l.key} className="flex justify-between gap-2"><span className="min-w-0 truncate">{l.label}</span><span>{money(l.amount)}</span></li>)}
                                </ul>
                            )}
                            <ul className="grid divide-y divide-line">
                                {sheetRow('price', [d.pricing.levels.length ? `${faNum(d.pricing.levels.length)} سطح` : 'بدون سطح', d.installments.count ? `${faNum(d.installments.count)} قسط` : 'پرداخت کامل', d.pricing.extras.length ? `${faNum(d.pricing.extras.length)} خدمت جانبی` : ''].filter(Boolean).join(' · '))}
                                {sheetRow('insurance', insurance.filter((c) => c.coverage?.terms.covered).map((c) => c.insurer.name).join('، ') || 'بیمه‌ای پوشش نمی‌دهد')}
                                {sheetRow('fees', 'سهم هر پزشک از این درمان')}
                            </ul>
                        </div>
                    </Card>
                    <Card title="شروع درمان">
                        <ul className="grid divide-y divide-line">
                            {sheetRow('start', [d.fields.length ? `${faNum(d.fields.length)} سؤال` : 'بی‌سؤال', startConditions ? `${faNum(startConditions)} شرط` : '', d.documents.length ? `${faNum(d.documents.length)} مدرک` : ''].filter(Boolean).join(' · '))}
                            {sheetRow('consult', consultation.own ? 'مشاورهٔ ویژهٔ این درمان' : 'پیش‌فرض مطب')}
                        </ul>
                    </Card>
                    <Card title="پزشکان و قرارداد">
                        <ul className="grid divide-y divide-line">
                            {sheetRow('team', `${faNum(allowed_doctors.filter((x) => x.allowed !== 'no').length)} پزشک${d.team?.length ? ` · ${faNum(d.team.length)} نقش تیم` : ''}`)}
                            {sheetRow('letters', (d.letters ?? []).length ? `${faNum((d.letters ?? []).length)} نامهٔ پیشنهادی` : 'قرارداد و رضایت‌نامه')}
                        </ul>
                    </Card>
                    <Card title="چارت دندان">
                        <Field label="چارت بیمارِ این درمان با این نما باز شود" hint="در پروندهٔ بیمار هر دو نما در دسترس است. با انتشار به کار می‌رود.">
                            <ChoiceCards size="sm" columns={2} value={d.chart_view ?? 'normal'} onChange={(v) => set({ chart_view: v as ChartView })} options={(['normal', 'perio'] as const).map((v) => ({ value: v, label: CHART_VIEW_LABELS[v] }))} />
                        </Field>
                    </Card>
                    <Card title="مواد و ترتیب">
                        <ul className="grid divide-y divide-line">
                            {sheetRow('materials', 'مواد هر سطح، برند پیش‌فرض و کیت جلسه‌ها')}
                            {plan_order_choices && sheetRow('order', (d.order ?? []).length ? `بعد از ${faNum((d.order ?? []).length)} درمان` : 'ترتیبی ندارد')}
                        </ul>
                    </Card>
                    <Card title="نسخه‌ها" padded={false}>
                        <ul className="divide-y divide-line text-[13px]">
                            {versions.map((v) => (
                                <li key={v.id} className="flex flex-wrap items-center justify-between gap-1 px-4 py-2">
                                    <span>نسخهٔ {faNum(v.version_no)}</span>
                                    <span className="text-muted">{v.status === 'published' ? `منتشر از ${faDate(v.published_at)}` : v.status === 'draft' ? 'پیش‌نویس (خودکار ذخیره می‌شود)' : 'بایگانی'}</span>
                                </li>
                            ))}
                        </ul>
                        {path.process && <p className="border-t border-line px-4 py-2 text-[12px] text-muted">مسیر درمان با هر انتشار همراه مرحله‌ها به‌روز می‌شود و نسخهٔ خودش ({faNum(path.process.version)}) را دارد.</p>}
                    </Card>
                </aside>
            </div>
            <Modal open={!!place.sheet} onClose={closeSheet} title={place.sheet ? SHEETS[place.sheet] : ''} wide>
                {place.sheet && sheetBody[place.sheet]()}
            </Modal>
            {typeEditing && <TypeEditor editing={typeEditing} owner={service.id} owners={owners} resourceKinds={resource_kinds} roles={roles} onClose={() => setTypeEditing(null)} ofTreatment />}
            {coverEditing && <CoverageEditor insurerId={coverEditing.insurer.id} title={`پوشش ${coverEditing.insurer.name} برای ${service.name}`} target="service" targetId={service.id} terms={coverEditing.coverage?.terms ?? null} onClose={() => setCoverEditing(null)} />}
            {docEdit && (
                <ContractLayerEditor
                    target={{ scope: 'service', id: service.id, name: service.name }}
                    kind={docEdit}
                    contract={contract}
                    upper={upperClauses(contract.layers, docEdit, categoryChain(categories, service.category_id))}
                    now={contract.now.service[service.id]?.[docEdit] ?? { level: 'clinic' }}
                    onClose={() => setDocEdit(null)}
                />
            )}
            {/* Room for the fixed bar, so the last card is never under it. */}
            <div className="h-24" aria-hidden />
            <PublishBar state={draft.state === 'saved' ? details.state : draft.state} changes={changes} publishing={publishing} onPublish={publish} />
        </AppLayout>
    );
}

/** «پیش از شروع» as conditions name it (the server's START). */
const START_PLACE = 'start';

/**
 * How many of the treatment's own conditions wait at one place, a condition before a session it no longer has
 * counting at the start (the server's rule). Inherited ones are not counted: they are the clinic's. Pure.
 */
function conditionCount(c: TreatmentConditions | undefined, visits: Session[], at: string): number {
    const later = new Set(visits.slice(1).map((s) => s.visit));
    return (c?.add ?? []).filter((x) => (later.has(x.before) ? x.before : START_PLACE) === at).length;
}

/** One row of a side card: what a sheet holds in a line, with a tap that opens it. */
function SideRow({ label, summary, lacking, onOpen }: { label: string; summary: ReactNode; lacking: boolean; onOpen: () => void }) {
    return (
        <li>
            <button type="button" aria-haspopup="dialog" className="flex min-h-12 w-full items-center gap-2 py-2 text-start hover:text-brand-700" onClick={onOpen}>
                <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-[14px] font-medium">{label}{lacking && <Badge tone="warn">کمبود</Badge>}</span>
                    <span className="block text-[12px] text-muted">{summary}</span>
                </span>
                <ChevronLeft size={16} className="shrink-0 text-faint" aria-hidden />
            </button>
        </li>
    );
}

/** A titled part of a session card; «فوری» when it saves at once rather than with the publish. */
function SessionPart({ title, instant = false, children }: { title: string; instant?: boolean; children: ReactNode }) {
    return (
        <div className="grid gap-2">
            <h4 className="text-[13px] font-semibold">{title}{instant && <Instant />}</h4>
            {children}
        </div>
    );
}

/** «قرارداد» and «رضایت‌نامه»: where each prints from now, and the editor of this treatment's own layer. */
function ContractRows({ contract, serviceId, onEdit }: { contract: ContractProps; serviceId: number; onEdit: (k: DocKind) => void }) {
    return (
        <div>
            <h3 className="mb-1 font-medium">قرارداد و رضایت‌نامه<Instant /></h3>
            <p className="mb-3 text-[13px] text-muted">از نزدیک‌ترین لایهٔ روشن چاپ می‌شود: خود درمان، بعد دسته‌اش، بعد متن کلی مطب. تغییر اینجا بدون انتشار و از سند بعدی به کار می‌رود.</p>
            <ul className="grid gap-2">
                {(['contract', 'consent'] as DocKind[]).map((k) => (
                    <li key={k} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2">
                        <span className="min-w-0 flex-1 text-[14px]">{DOC_LABELS[k]}: <LayerSource from={contract.now.service[serviceId]?.[k] ?? { level: 'clinic' }} /></span>
                        <button type="button" className="btn-secondary min-h-9" onClick={() => onEdit(k)}>تنظیم</button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * «کمبودها»: every required gap of the one readiness check and every draft error, each with a tap to where it is
 * fixed (never cut to the first few); the optional notes (fee, insurance, materials, advice) folded beneath.
 */
function ServiceHealth({ problems, notes, onOpen }: { problems: Problem[]; notes: Gap[]; onOpen: (at: string) => void }) {
    const line = (p: Problem, i: number) => {
        const place = placeOf(p.at);
        return <li key={i}><button type="button" className="min-h-9 text-start hover:underline" onClick={() => onOpen(p.at)}>{p.text} {place && <span className="text-muted">← {placeLabel(place)}</span>}</button></li>;
    };
    const optional = notes.length > 0 && (
        <details className="mt-2 text-[13px]">
            <summary className="cursor-pointer text-muted">{faNum(notes.length)} مورد اختیاری</summary>
            <ul className="mt-1 grid gap-1">{notes.map((n, i) => line({ at: n.at, text: n.text }, i))}</ul>
        </details>
    );
    if (!problems.length) {
        return (
            <div className="mb-4 rounded-xl bg-mint px-4 py-2 text-[13px]">
                <p className="flex items-center gap-2 text-ok"><Check size={16} />این درمان آماده است.</p>
                {optional}
            </div>
        );
    }
    return (
        <div className="mb-4 rounded-xl bg-sun px-4 py-3 text-[13px]" role="status">
            <p className="mb-1 flex items-center gap-2 font-medium text-warn"><AlertTriangle size={16} />کمبودها ({faNum(problems.length)})</p>
            <ul className="grid gap-1">{problems.map(line)}</ul>
            {optional}
        </div>
    );
}

/** A category and each one above it, nearest first. */
function categoryChain(categories: Array<{ id: number; parent_id: number | null }>, id: number | null): number[] {
    const chain: number[] = [];
    for (let at = id; at !== null; at = categories.find((c) => c.id === at)?.parent_id ?? null) chain.push(at);
    return chain;
}

/** What the server reports a hand-made path would lose (domain/services/pathLosses.ts). */
interface StageLoss { stage: string; dropped: boolean; lost: string[] }

/**
 * «مسیر سفارشی» (decisions/0318): a path made by hand in the retired builder. The report of what rebuilding it from the
 * list would drop comes first, so the owner decides knowing; the switch only asks for it at the next publish, and
 * treatments already running stay on their version.
 */
function CustomPath({ losses, rebuild, onRebuild }: { losses: StageLoss[]; rebuild: boolean; onRebuild: (v: boolean) => void }) {
    return (
        <div className="grid gap-2 rounded-xl bg-sun px-4 py-3 text-[13px]">
            <p><Badge tone="warn">مسیر سفارشی</Badge> این مسیر پیش‌تر دستی ساخته شده و فهرست مرحله‌ها آن را عوض نمی‌کند.</p>
            {losses.length ? (
                <>
                    <p>اگر دوباره از مرحله‌ها ساخته شود، این‌ها کنار می‌روند:</p>
                    <ul className="grid gap-1" aria-label="آنچه کنار می‌رود">
                        {losses.map((l, i) => (
                            <li key={i}><span className="font-medium">{l.stage}</span>{l.dropped ? ' (کل مرحله)' : ''}: {l.lost.join('، ')}</li>
                        ))}
                    </ul>
                </>
            ) : <p>ساختن دوباره از مرحله‌ها چیزی از آن کم نمی‌کند.</p>}
            <Toggle checked={rebuild} onChange={onRebuild} label="با انتشار بعدی، مسیر دوباره از مرحله‌ها ساخته شود" />
            {rebuild && <p className="text-muted">درمان‌های در جریان روی نسخهٔ خودشان می‌مانند؛ درمان‌هایی که از این پس شروع شوند مسیر تازه را می‌گیرند.</p>}
        </div>
    );
}
