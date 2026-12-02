/**
 * «چون …»: the one sentence that says why the clinic's records made a task (decisions/0320, owner's go 2026-11-13; the
 * strategy review's «دلیل ساخت کار»). The inbox shows it under every automatic task so nobody has to guess why the work
 * is theirs.
 *
 * Rules: the sentence is read from what made the task (its `source` and `source_ref`, as the modules that create tasks
 * write them), never stored, so old tasks get one too; a rule's task names its rule (automation/rules.ts `ruleReasons`,
 * decisions/0134); a task written by hand has none (its writer is its reason); an unknown reference falls back to the
 * source's word, never to a guess.
 * Never: name the patient or their health (the row already shows who), or read the database.
 */

/** What a reason is read from. */
export interface Reasoned {
    source: string;
    source_ref: string | null;
}

/** Reference patterns, in the order they are tried; each names what happened, from the patient's or the clinic's side. */
const BY_REF: Array<[RegExp, string]> = [
    [/^stage:\d+:book$/, 'چون مرحلهٔ بعد درمان نوبت می‌خواهد'],
    [/^stage:\d+:sla$/, 'چون مهلت مرحله‌ای از درمان گذشته است'],
    [/^stage:\d+$/, 'چون درمان بیمار به این مرحله رسیده است'],
    [/^stage:\d+:/, 'چون مرحلهٔ درمان این کار را لازم دارد'],
    [/^appt:\d+:no_show$/, 'چون بیمار سر نوبتش نیامد'],
    [/^lead:\d+:follow$/, 'چون روز پیگیری این متقاضی رسیده است'],
    [/^lost:/, 'چون بیمار در درمان است و نوبتی ندارد'],
    [/^survey:\d+:low$/, 'چون بیمار در نظرسنجی ناراضی بود'],
    [/^callback:/, 'چون تماسی بی‌پاسخ ماند'],
    [/^proposal:\d+:/, 'چون طرح درمان ارائه شد و بیمار هنوز تصمیم نگرفته است'],
    [/^plan_row:\d+$/, 'چون درمانی به پروندهٔ بیمار اضافه شد و هنوز شروع نشده است'],
    [/^referral:\d+:return$/, 'چون بیمار از ارجاع برمی‌گردد'],
    [/^referral:\d+:colleague$/, 'چون همکار بیمار را به شما ارجاع داد'],
    [/^referral:\d+$/, 'چون بیمار به مطب دیگری ارجاع شد'],
    [/^insurance_approval:\d+$/, 'چون بیمه پیش از شروع درمان تأیید می‌خواهد'],
    [/^linked:/, 'چون درمان همراه خودکار شروع نشد'],
    [/^knowledge:/, 'چون نکته‌های ضروری دانشنامه هنوز تأیید نشده است'],
    [/^data:condition:/, 'چون شرطی از درمان هنوز فراهم نیست'],
    [/^data:/, 'چون اطلاعات مطب این کار را لازم دارد'],
    [/^incident:\d+$/, 'چون بیمار در اپلیکیشن مشکلی گزارش کرد'],
    [/^messages:\d+$/, 'چون بیمار در اپلیکیشن پیام داده است'],
    [/^photos:\d+$/, 'چون بیمار عکس پیشرفت درمان فرستاده است'],
    [/^ortho-ir:/, 'چون نوبتی از ارتو رسید که کار دارد'],
    [/^series:\d+:/, 'چون نوبت این کار تکراری رسیده است'],
];

/** The source's own sentence, when the reference says nothing more. */
const BY_SOURCE: Record<string, string> = {
    process: 'چون مسیر درمان بیمار این کار را لازم دارد',
    scheduling: 'چون نوبت‌دهی این کار را لازم دارد',
    completion: 'چون پروندهٔ بیمار کامل نیست',
    app: 'چون بیمار در اپلیکیشن منتظر است',
    call: 'چون تماسی بی‌پاسخ ماند',
    data: 'چون اطلاعات مطب این کار را لازم دارد',
    recurring: 'چون نوبت این کار تکراری رسیده است',
};

/**
 * The «چون …» sentence of an automatic task, `rule` naming the rule that made it when there is one; null for a task
 * written by hand. Pure.
 */
export function reasonOf(t: Reasoned, rule: string | null = null): string | null {
    if (rule) return `چون قانون «${rule}» آن را ساخت`;
    if (t.source === 'manual') return null;
    const ref = t.source_ref ?? '';
    const hit = BY_REF.find(([re]) => re.test(ref));
    return hit ? hit[1] : (BY_SOURCE[t.source] ?? null);
}
