import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The owner's word list (decisions/0281, 2026-11-08): words replaced by plain, everyday Persian must not
 * come back into the screens. Only words that have no other meaning in the app are listed; «کلید»,
 * «اسلات», «کادر» and «داده» keep other meanings and are left out on purpose. «لید» and «اسناد» joined the list with
 * decisions/0295 (one name for enquiries: «متقاضی»; the documents tab is «مدارک»). The kit is Ortho Core's
 * copy and is not ours to change.
 */
const RETIRED = ['لید(?![\u0620-\u06FF])', 'اسناد', 'جلوی مطب', 'پشت مطب', 'سرنخ', 'میز کار', 'شاخص‌ها', 'سیاست‌های مطب', 'سهمیه', 'پرکیس', 'فرآیند', 'ماژول', 'پرتال', 'سطر', 'توکن', 'فاکتور', 'صورتحساب', 'لیست', 'پلتفرم', 'قاعده', 'قواعد', 'رشته‌های درمانی', 'اقدام‌های بالینی'];

/** Guesses a scanned file's kind from its name; old scans are still named «فاکتور». */
const KEPT = ['shared/kindGuess.ts'];
const ROOT = join(import.meta.dirname, '..', '..');
const SOURCES = ['client/src', 'server/src', 'shared'];
/** A Persian letter, so «پیش‌فاکتور» (a pre-invoice, kept) is not read as «فاکتور». */
const LETTER = '[\\u0620-\\u065F\\u066E-\\u06D3\\u06D5-\\u06FF\\u200C]';

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === 'kit' || name === 'node_modules' ? [] : sourceFiles(path);
        return /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

describe('plain wording (decisions/0281)', () => {
    it('keeps the retired words out of the app', () => {
        const pattern = new RegExp(`(?<!${LETTER})(${RETIRED.join('|')})`, 'u');
        const found = SOURCES.flatMap((src) => sourceFiles(join(ROOT, src))).filter((file) => !KEPT.includes(relative(ROOT, file))).flatMap((file) =>
            readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
                const hit = pattern.exec(line);
                return hit ? [`${relative(ROOT, file)}:${i + 1} «${hit[1]}»`] : [];
            }),
        );
        expect(found).toEqual([]);
    });
});
