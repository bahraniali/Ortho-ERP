/**
 * The "expand, then contract" rule for migrations (decisions/0378), checked by test/additiveMigrations.test.ts in
 * the release gate.
 *
 * Why: a blue-green update (decisions/0379) migrates the database while the old version still answers, and a rollback
 * puts the old version back on the new schema. Both work only if a migration never takes away or narrows what the
 * previous version reads and writes. So a migration may add tables, nullable columns or columns with a default, and
 * indexes; it may not drop or rename a table or column, change a column's type, or add a NOT NULL column without a
 * default (the old version's inserts would fail).
 *
 * A removal is still possible two releases later: the file says `-- contract: needs <version>`, naming the release
 * whose code stopped using the thing; every server must already run it, and the gate checks that this version is
 * older than the one being built.
 *
 * Widening a column in place (a longer VARCHAR, a bigger integer, an ENUM with values added at the end) keeps the old
 * version working, so a file whose MODIFY statements only widen says why on a `-- widens: <what and why>` line, and
 * its MODIFY statements are then accepted; every other rule still applies to it.
 *
 * Pure text checks, no database: it must never run or rewrite a migration.
 */

/** A statement the rule refuses, with the reason shown in the failing test. */
export interface ContractStatement {
    statement: string;
    reason: string;
}

/** Statements that are fine although they say DROP: recreated objects that hold no data the old code reads. */
const HARMLESS_DROP = /\bDROP\s+(INDEX|KEY|FOREIGN\s+KEY|CONSTRAINT|CHECK|TRIGGER|PROCEDURE|FUNCTION|VIEW|EVENT)\b/i;

const RULES: Array<{ pattern: RegExp; reason: string; unless?: RegExp; widening?: true }> = [
    { pattern: /\bDROP\s+TABLE\b/i, reason: 'drops a table the previous version may read' },
    { pattern: /\bDROP\s+(COLUMN\s+)?(IF\s+EXISTS\s+)?`?\w+`?\s*$/i, reason: 'drops a column the previous version may read', unless: HARMLESS_DROP },
    { pattern: /\bRENAME\s+(TABLE|COLUMN|TO|AS)\b/i, reason: 'renames something the previous version uses' },
    { pattern: /\bCHANGE\s+(COLUMN\s+)?`?\w+`?\s+`?\w+`?/i, reason: 'renames or retypes a column (CHANGE)' },
    { pattern: /\bMODIFY\s+(COLUMN\s+)?`?\w+`?/i, reason: 'retypes a column (MODIFY); if it only widens, say so on a `-- widens:` line', widening: true },
    { pattern: /\bTRUNCATE\b/i, reason: 'empties a table' },
    { pattern: /\bADD\s+(COLUMN\s+)?(IF\s+NOT\s+EXISTS\s+)?`?\w+`?\s+[^,;]*\bNOT\s+NULL\b(?![^,;]*\bDEFAULT\b)(?![^,;]*\bAUTO_INCREMENT\b)/i, reason: "adds a NOT NULL column without a default: the previous version's inserts would fail" },
];

/** Strip `-- …` and `/* … *\/` comments so a word in a comment never trips the rule. */
function withoutComments(sql: string): string {
    return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

/** Split ALTER TABLE clauses so each `DROP …`/`ADD …` is judged alone. */
function clauses(statement: string): string[] {
    return statement.split(/,(?![^()]*\))/).map((c) => c.trim());
}

/**
 * The statements in a migration that break the previous version.
 * @param sql the migration file's text.
 * @returns each offending statement (trimmed) and why; empty when the file only adds.
 */
export function contractStatements(sql: string): ContractStatement[] {
    const found: ContractStatement[] = [];
    const widens = /^--\s*widens:\s*\S/im.test(sql);
    for (const raw of withoutComments(sql).split(';')) {
        const statement = raw.replace(/\s+/g, ' ').trim();
        // Only schema changes can take something away; data statements and new tables (whose NOT NULL columns no
        // old code writes) are left alone, so a word inside a string value never trips the rule.
        if (!/^(ALTER|DROP|RENAME|TRUNCATE)\b/i.test(statement)) continue;
        for (const clause of clauses(statement)) {
            for (const rule of RULES) {
                if (rule.widening && widens) continue;
                if (rule.pattern.test(clause) && !(rule.unless && rule.unless.test(clause))) found.push({ statement, reason: rule.reason });
            }
        }
    }
    return found;
}

/**
 * The release a contract migration waits for, from its `-- contract: needs <version>` line.
 * @returns the version, or an empty string when the file has no such line.
 */
export function contractNeeds(sql: string): string {
    return /^--\s*contract:\s*needs\s+(\d+\.\d+\.\d+)\s*$/im.exec(sql)?.[1] ?? '';
}

/** Compare two `x.y.z` versions: negative when a is older. */
export function compareVersions(a: string, b: string): number {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0);
    return 0;
}
