/**
 * After a run (Playwright's globalTeardown): the scenarios' counts (metrics.ts) as one table in
 * e2e/.out/baseline.md, to compare with the committed e2e/BASELINE.md. With E2E_WRITE_BASELINE=1 the table
 * replaces e2e/BASELINE.md's measured part; a phase does that only when it means to move the baseline.
 * Never: fail the run; a missing count only leaves its row out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { OUT_DIR } from './harness';
import type { ScenarioCounts } from './metrics';

const BASELINE = path.join(__dirname, '..', 'BASELINE.md');
const START = '<!-- measured:start -->';
const END = '<!-- measured:end -->';

/** The counts written by this run's scenarios, in the scenarios' order, phone before desktop. */
function readCounts(): ScenarioCounts[] {
    const dir = path.join(OUT_DIR, 'metrics');
    if (!fs.existsSync(dir)) return [];
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ScenarioCounts);
    return all.sort((a, b) => a.scenario.localeCompare(b.scenario) || b.project.localeCompare(a.project));
}

/** A scenario's title without its Playwright tags (` @desk`). Pure. */
const title = (scenario: string) => scenario.replace(/\s*@\w+/g, '');

/** The table and the dead ends, as Markdown. Pure. */
export function table(rows: ScenarioCounts[]): string {
    const head = '| scenario | viewport | screens | dialogs | taps | fields typed | by actor (screens/taps) |\n|---|---|---:|---:|---:|---:|---|';
    const lines = rows.map((r) => {
        const actors = Object.entries(r.byActor).map(([a, c]) => `${a}: ${c.screens}/${c.taps}`).join('; ');
        return `| ${title(r.scenario)} | ${r.project} | ${r.screens} | ${r.dialogs} | ${r.taps} | ${r.fields} | ${actors} |`;
    });
    const ends = rows.filter((r) => r.deadEnds.length).map((r) => `- ${title(r.scenario)} (${r.project}): ${r.deadEnds.join('؛ ')}`);
    return [head, ...lines, '', '**Dead ends the flows had to work around:**', '', ...(ends.length ? ends : ['- none'])].join('\n');
}

export default async function writeBaseline(): Promise<void> {
    const rows = readCounts();
    if (!rows.length) return;
    const measured = table(rows);
    fs.writeFileSync(path.join(OUT_DIR, 'baseline.md'), `${measured}\n`);
    if (process.env.E2E_WRITE_BASELINE !== '1' || !fs.existsSync(BASELINE)) return;
    const doc = fs.readFileSync(BASELINE, 'utf8');
    const from = doc.indexOf(START);
    const to = doc.indexOf(END);
    if (from < 0 || to < from) return;
    fs.writeFileSync(BASELINE, `${doc.slice(0, from + START.length)}\n${measured}\n${doc.slice(to)}`);
}
