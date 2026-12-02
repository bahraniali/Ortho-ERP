/**
 * The words of cheque management (decisions/0327): a received cheque's states, the steps of its life and the banks the
 * forms suggest. One list for the server (stored on `cheques.status`, `cheque_events.kind`) and the browser.
 *
 * Rules: the keys are stored and never change; only the labels may. The bank is free text: the list only suggests,
 * because banks merge and rename (several merged into Sepah in 2019–2020) and an old cheque keeps its printed name.
 * Never: import anything; this file is read by the server and the browser alike.
 */

/**
 * A received cheque's states. `in_hand`: in the clinic's safe; `deposited`: handed to the bank to collect; `cleared`:
 * the money arrived (its payments are paid); `bounced`: the bank refused it (its payments failed); `returned`: given
 * back to its owner, unpaid; `transferred`: passed on to a lab, a supplier or another payee (decisions/0328), waiting
 * to hear that they cashed it.
 */
export const RECEIVED_CHEQUE_STATUSES = {
    in_hand: 'در صندوق',
    deposited: 'واگذار به بانک',
    transferred: 'انتقال به غیر',
    cleared: 'وصول‌شده',
    bounced: 'برگشتی',
    returned: 'استرداد شده',
} as const;
export type ReceivedChequeStatus = keyof typeof RECEIVED_CHEQUE_STATUSES;

/**
 * A cheque the clinic wrote (decisions/0329). `issued`: written and handed to the payee; `passed`: paid from the
 * clinic's account; `bounced`: refused by the bank; `void`: taken back unpaid, or a spoiled leaf written off.
 */
export const ISSUED_CHEQUE_STATUSES = {
    issued: 'صادرشده',
    passed: 'پاس‌شده',
    bounced: 'برگشتی',
    void: 'باطل',
} as const;
export type IssuedChequeStatus = keyof typeof ISSUED_CHEQUE_STATUSES;

/** The steps a cheque's history shows, in the desk's words. */
export const CHEQUE_EVENT_LABELS = {
    received: 'دریافت',
    deposited: 'واگذاری به بانک',
    transferred: 'انتقال به غیر',
    cleared: 'وصول',
    bounced: 'برگشت',
    returned: 'استرداد',
    extended: 'تمدید سررسید',
    issued: 'صدور',
    passed: 'پاس شدن',
    voided: 'ابطال',
} as const;
export type ChequeEventKind = keyof typeof CHEQUE_EVENT_LABELS;

/** Who a received cheque can be passed on to: one of the clinic's dental labs, a supplier, or anyone named. */
export const CHEQUE_PAYEE_KINDS = { lab: 'لابراتوار', supplier: 'تأمین‌کننده', other: 'دیگری' } as const;
export type ChequePayeeKind = keyof typeof CHEQUE_PAYEE_KINDS;

/** Banks the forms suggest, the common ones first; anything else may be typed. */
export const BANK_SUGGESTIONS = [
    'ملی',
    'ملت',
    'صادرات',
    'تجارت',
    'سپه',
    'کشاورزی',
    'مسکن',
    'رفاه کارگران',
    'پست بانک',
    'پارسیان',
    'پاسارگاد',
    'سامان',
    'اقتصاد نوین',
    'کارآفرین',
    'سینا',
    'شهر',
    'دی',
    'سرمایه',
    'خاورمیانه',
    'ایران زمین',
    'گردشگری',
    'توسعه تعاون',
    'توسعه صادرات',
    'صنعت و معدن',
    'قرض‌الحسنه مهر ایران',
    'قرض‌الحسنه رسالت',
    'موسسه اعتباری ملل',
    'موسسه اعتباری نور',
] as const;
