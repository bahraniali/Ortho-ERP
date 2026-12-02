import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareVersions, contractNeeds, contractStatements } from '../src/db/additiveRule.js';
import { MIGRATIONS_DIR, migrationEntries } from '../src/db/migrator.js';

/**
 * decisions/0378: every migration after the rule began only adds, so the previous version keeps working on the new
 * schema during a blue-green switch and after a rollback. A removal waits for `-- contract: needs <older version>`.
 */
const RULE_STARTS_AFTER = '0316';
const VERSION = (JSON.parse(fs.readFileSync(path.join(MIGRATIONS_DIR, '..', 'package.json'), 'utf8')) as { version: string }).version;

describe('migrations only add (expand, then contract)', () => {
    // Every migration a release runs, plugins' included (`<plugin>/<file>`): an old release meets them all.
    const checked = migrationEntries().filter((m) => m.name.includes('/') || m.name.slice(0, 4) > RULE_STARTS_AFTER);
    const byName = new Map(checked.map((m) => [m.name, m.path]));

    it.each(checked.length ? checked.map((m) => m.name) : ['(none yet)'])('%s keeps the previous version working', (file: string) => {
        if (file === '(none yet)') return;
        const text = fs.readFileSync(byName.get(file)!, 'utf8');
        const needs = contractNeeds(text);
        if (needs) {
            expect(compareVersions(needs, VERSION), `${file} waits for ${needs}, which is not older than ${VERSION}`).toBeLessThan(0);
            return;
        }
        expect(contractStatements(text)).toEqual([]);
    });
});

describe('the rule itself', () => {
    const reasons = (sql: string) => contractStatements(sql).map((s) => s.reason);

    it('allows new tables, nullable or defaulted columns, indexes and data changes', () => {
        expect(
            reasons(`
            CREATE TABLE IF NOT EXISTS t (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(10) NOT NULL);
            ALTER TABLE t ADD COLUMN note TEXT NULL, ADD COLUMN state VARCHAR(10) NOT NULL DEFAULT 'open';
            ALTER TABLE t ADD INDEX t_name (name), DROP INDEX old_idx, DROP FOREIGN KEY fk_old;
            DROP TRIGGER IF EXISTS t_capture;
            UPDATE t SET note = 'drop table x; modify y' WHERE id = 1;
            -- DROP TABLE in a comment
        `),
        ).toEqual([]);
    });

    it('refuses drops, renames, retypes, truncates and NOT NULL columns without a default', () => {
        expect(reasons('DROP TABLE old;')).toEqual(['drops a table the previous version may read']);
        expect(reasons('ALTER TABLE t DROP COLUMN note;')).toHaveLength(1);
        expect(reasons('ALTER TABLE t DROP COLUMN IF EXISTS note, ADD COLUMN x INT NULL;')).toHaveLength(1);
        expect(reasons('ALTER TABLE t RENAME COLUMN a TO b;').length).toBeGreaterThan(0);
        expect(reasons('RENAME TABLE a TO b;').length).toBeGreaterThan(0);
        expect(reasons('ALTER TABLE t CHANGE COLUMN a b INT;')).toHaveLength(1);
        expect(reasons('ALTER TABLE t MODIFY a VARCHAR(5);')).toHaveLength(1);
        expect(reasons('TRUNCATE TABLE t;')).toHaveLength(1);
        expect(reasons('ALTER TABLE t ADD COLUMN must INT NOT NULL;')).toHaveLength(1);
    });

    it('accepts MODIFY only when the file says it widens', () => {
        expect(reasons("-- widens: ENUM gets 'sms' at the end\nALTER TABLE t MODIFY kind ENUM('a','sms') NOT NULL;")).toEqual([]);
        expect(reasons("-- widens: longer name\nALTER TABLE t MODIFY name VARCHAR(200), DROP COLUMN x;")).toHaveLength(1);
    });

    it('reads the contract line and orders versions', () => {
        expect(contractNeeds('-- contract: needs 0.26.0\nALTER TABLE t DROP COLUMN x;')).toBe('0.26.0');
        expect(contractNeeds('ALTER TABLE t ADD COLUMN x INT NULL;')).toBe('');
        expect(compareVersions('0.26.0', '0.27.0')).toBeLessThan(0);
        expect(compareVersions('1.0.0', '0.27.0')).toBeGreaterThan(0);
    });
});
