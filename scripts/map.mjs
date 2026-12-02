#!/usr/bin/env node
/**
 * The generated code map (decisions/0311, owner's go 2026-11-10): reads the code itself and writes
 * docs/map.md, one greppable line per module, route group, page, migration and decision, so a developer
 * or an agent finds where to change something without reading the 160 KB history first.
 *
 * Rules it guarantees:
 * - everything comes from the files: a module's line is the first sentence of its header block and its
 *   export names; a module without a header block is listed under «Missing headers», never described;
 * - the output is deterministic (sorted paths, no dates or timings), so `--check` can compare it byte for
 *   byte; server/test/map.test.ts runs that check with the suite, so the map never drifts;
 * - cross-references are what the code says: routes.ts's route names and handlers, the pages each
 *   controller renders with `render(req, res, '<Page>')`, and which http files import each domain module.
 * Never: execute or import the application's code (it is parsed with the TypeScript compiler only), or
 * read server/src/kit, which is Core's copy and documented there.
 *
 * Usage: `npm run map` (write docs/map.md) or `node scripts/map.mjs --check` (exit 1 when stale).
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');
const PARTS_DIR = path.join(ROOT, 'docs/map');
// Long header sentences and export lists are cut here so each module stays one readable line.
const SENTENCE_MAX = 150;
const EXPORTS_MAX = 12;

/** Every .ts/.tsx file under `dir` (relative to the repo root), sorted, skipping declaration files. */
function sourceFiles(dir) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return [];
    const out = [];
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) out.push(...sourceFiles(rel));
        else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(rel);
    }
    return out.sort();
}

function parse(rel) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function isExported(node) {
    return (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0;
}

function commentsBefore(sf, node) {
    return (ts.getLeadingCommentRanges(sf.text, node.pos) ?? []).map((c) => ({ ...c, text: sf.text.slice(c.pos, c.end) }));
}

/**
 * The module's header block, or '' when it has none. A comment counts as the header when it opens the
 * file before the imports, or stands between the imports and the code without being the doc comment of
 * the first exported declaration (a comment glued to `export function` documents that function). In a
 * file without imports, a block of several lines at the very top is the header even when an export
 * follows it directly (roles.ts); a one-line comment there is that export's doc (lib/errors.ts).
 */
function headerComment(sf) {
    const statements = sf.statements;
    if (statements.length === 0) return '';
    const first = statements[0];
    const firstCode = statements.find((s) => !ts.isImportDeclaration(s)) ?? first;
    const candidates = ts.isImportDeclaration(first) ? commentsBefore(sf, first) : [];
    if (candidates.length > 0) return candidates[0].text;
    const before = commentsBefore(sf, firstCode);
    if (before.length === 0) return '';
    if (before.length > 1) return before[0].text;
    const only = before[0];
    const opensFile = firstCode === first && sf.text.slice(0, only.pos).trim() === '';
    if (opensFile && only.text.split('\n').length > 2) return only.text;
    const gap = sf.text.slice(only.end, firstCode.getStart(sf));
    const gluedToExport = !/\n\s*\n/.test(gap) && isExported(firstCode);
    return gluedToExport ? '' : only.text;
}

/** The first sentence of a comment's first paragraph, cut at SENTENCE_MAX. */
function firstSentence(comment) {
    const lines = comment
        .replace(/^\/\*\*?/, '')
        .replace(/\*\/$/, '')
        .split('\n')
        .map((l) => l.replace(/^\s*(\*|\/\/)\s?/, '').trim());
    const para = [];
    for (const l of lines) {
        if (l === '' && para.length > 0) break;
        if (l !== '') para.push(l);
    }
    const text = para.join(' ').replace(/\s+/g, ' ').trim();
    const end = text.search(/(?<!\b(?:e\.g|i\.e|vs|etc))\.(\s|$)/);
    const sentence = end >= 0 ? text.slice(0, end + 1) : text;
    if (sentence.length <= SENTENCE_MAX) return sentence;
    return `${sentence.slice(0, sentence.lastIndexOf(' ', SENTENCE_MAX))} …`;
}

function declarationNames(node) {
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.map((d) => d.name.getText());
    if (node.name) return [node.name.getText()];
    return ['default'];
}

/** The names a module exports, in source order. */
function exportNames(sf) {
    const names = [];
    for (const s of sf.statements) {
        if (ts.isExportDeclaration(s)) {
            if (s.exportClause && ts.isNamedExports(s.exportClause)) names.push(...s.exportClause.elements.map((e) => e.name.text));
            else if (s.moduleSpecifier) names.push(`* from ${s.moduleSpecifier.text}`);
        } else if (ts.isExportAssignment(s)) names.push('default');
        else if (isExported(s)) {
            const isDefault = (ts.getCombinedModifierFlags(s) & ts.ModifierFlags.Default) !== 0;
            names.push(...(isDefault ? ['default'] : declarationNames(s)));
        }
    }
    return names;
}

function exportList(names) {
    if (names.length === 0) return '';
    const shown = names.slice(0, EXPORTS_MAX).join(', ');
    return names.length > EXPORTS_MAX ? `${shown} +${names.length - EXPORTS_MAX}` : shown;
}

/** Relative imports of a module, resolved to repo-relative .ts/.tsx paths that exist. */
function relativeImports(sf, rel) {
    const out = [];
    for (const s of sf.statements) {
        const spec = (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier ? s.moduleSpecifier.text : null;
        if (!spec || !spec.startsWith('.')) continue;
        const base = path.posix.join(path.posix.dirname(rel), spec).replace(/\.js$/, '');
        const hit = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => fs.existsSync(path.join(ROOT, p)));
        if (hit) out.push(hit);
    }
    return out;
}

/** Page component names a controller renders with `render(req, res, '<Page>', …)`. */
function renderedPages(sf) {
    const pages = new Set();
    const visit = (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'render') {
            const page = n.arguments[2];
            if (page && ts.isStringLiteralLike(page)) pages.add(page.text);
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return [...pages].sort();
}

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

/** Which import binding (alias or name) points at which controller file, from routes.ts's imports. */
function controllerBindings(sf, rel) {
    const bindings = new Map();
    for (const s of sf.statements) {
        if (!ts.isImportDeclaration(s) || !s.importClause?.namedBindings) continue;
        const file = relativeImports({ statements: [s] }, rel)[0];
        if (!file) continue;
        const nb = s.importClause.namedBindings;
        if (ts.isNamespaceImport(nb)) bindings.set(nb.name.text, file);
        else for (const e of nb.elements) bindings.set(e.name.text, file);
    }
    return bindings;
}

/**
 * Every named route in routes.ts as { name, file }: the group name prefixes (`group({ name: 'app.' })`)
 * applied, and `file` the controller of its last handler (or 'inline').
 */
function namedRoutes(rel) {
    const sf = parse(rel);
    const bindings = controllerBindings(sf, rel);
    const routes = [];
    const handlerFile = (h) => {
        const id = ts.isPropertyAccessExpression(h) ? h.expression : h;
        return (ts.isIdentifier(id) && bindings.get(id.text)) || 'inline';
    };
    const visit = (n, prefix) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
            const method = n.expression.name.text;
            const [a0, a1] = n.arguments;
            if (method === 'group' && a0 && ts.isObjectLiteralExpression(a0)) {
                const nameProp = a0.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'name');
                const add = nameProp && ts.isStringLiteralLike(nameProp.initializer) ? nameProp.initializer.text : '';
                n.arguments.slice(1).forEach((arg) => visit(arg, prefix + add));
                return;
            }
            if (ROUTE_METHODS.has(method) && a0 && a1 && ts.isStringLiteralLike(a0) && ts.isStringLiteralLike(a1)) {
                routes.push({ name: prefix + a1.text, file: handlerFile(n.arguments[n.arguments.length - 1]) });
                return;
            }
        }
        ts.forEachChild(n, (c) => visit(c, prefix));
    };
    visit(sf, '');
    return routes;
}

/** Collapses route names that share a first segment: `patients.index, patients.show` → `patients.{index,show}`. */
function compactRouteNames(names) {
    const groups = new Map();
    for (const n of [...new Set(names)].sort()) {
        const dot = n.indexOf('.');
        const head = dot < 0 ? n : n.slice(0, dot);
        const tail = dot < 0 ? '' : n.slice(dot + 1);
        if (!groups.has(head)) groups.set(head, []);
        groups.get(head).push(tail);
    }
    return [...groups].map(([head, tails]) => {
        const rest = tails.filter((t) => t !== '');
        const bare = tails.length > rest.length ? [head] : [];
        if (rest.length === 0) return head;
        if (rest.length === 1) return [...bare, `${head}.${rest[0]}`].join(', ');
        return [...bare, `${head}.{${rest.join(',')}}`].join(', ');
    }).join(', ');
}

/** Scans every source file once: header, exports, imports, rendered pages. */
function readModules(files) {
    const modules = new Map();
    for (const rel of files) {
        const sf = parse(rel);
        const header = headerComment(sf);
        modules.set(rel, {
            rel,
            sentence: header ? firstSentence(header) : '',
            exports: exportNames(sf),
            imports: relativeImports(sf, rel),
            pages: rel.includes('/http/') ? renderedPages(sf) : [],
        });
    }
    return modules;
}

function short(rel) {
    return rel.replace(/^server\/src\//, '').replace(/^client\/src\//, '').replace(/\.tsx?$/, '');
}

function moduleLine(m, extra = '') {
    const parts = [`- \`${short(m.rel)}\``];
    parts.push(m.sentence ? `— ${m.sentence}` : '— (no header)');
    const ex = exportList(m.exports);
    if (ex) parts.push(`Exports: ${ex}.`);
    if (extra) parts.push(extra);
    return parts.join(' ');
}

function groupBy(items, keyOf) {
    const out = new Map();
    for (const it of items) {
        const k = keyOf(it);
        if (!out.has(k)) out.set(k, []);
        out.get(k).push(it);
    }
    return out;
}

function migrationsSection() {
    const dir = path.join(ROOT, 'server/migrations');
    return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => {
        const first = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').find((l) => l.startsWith('--'));
        const note = first ? first.replace(/^--\s*/, '').trim() : '(no comment)';
        return `- ${f.replace(/\.sql$/, '')} — ${note}`;
    });
}

function decisionsSection() {
    const dir = path.join(ROOT, 'docs/decisions');
    return fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.md$/.test(f)).sort().map((f) => {
        const title = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').find((l) => l.startsWith('# '));
        return `- ${f.slice(0, 4)} — ${title ? title.replace(/^#\s*(\d{4}\s*[—:-]?\s*)?/, '').trim() : f}`;
    });
}

/** Every file under `dir` that is code or configuration (not notes, package files or run output), sorted. */
function opsFiles(dir) {
    const abs = path.join(ROOT, dir);
    const out = [];
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
            if (!['node_modules', '.out'].includes(e.name)) out.push(...opsFiles(rel));
        } else if (!/\.(md|json)$|^\./.test(e.name)) out.push(rel);
    }
    return out.sort();
}

/** First sentence of a shell, systemd or PEM file's opening `#` comment, after the shebang. */
function hashCommentSentence(rel) {
    const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
    const start = lines[0]?.startsWith('#!') ? 1 : 0;
    const comment = [];
    for (const l of lines.slice(start)) {
        if (!l.startsWith('#')) break;
        comment.push(l.replace(/^#\s?/, ''));
    }
    return comment.length ? firstSentence(comment.join('\n')) : '';
}

/** One line per deploy, script and e2e file, with its opening comment's first sentence. */
function opsLines(files) {
    return files.map((rel) => {
        const sentence = /\.(m?[jt]s|mts)$/.test(rel) ? (() => {
            const header = headerComment(parse(rel));
            return header ? firstSentence(header) : '';
        })() : hashCommentSentence(rel);
        return `- \`${rel}\` — ${sentence || '(no header)'}`;
    });
}

/** GitHub-style anchor of a heading, so the index links land on the part's section. */
function anchor(heading) {
    return heading.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ /g, '-');
}

/** One index line per group: `[label](part#anchor) (count): module, module`, names relative to `base`. */
function indexLine(label, files, part, heading, base) {
    const names = files.map((f) => (base ? path.posix.relative(base, f) : path.posix.basename(f)).replace(/\.tsx?$/, ''));
    return `- [${label}](map/${part}#${anchor(heading)}) (${files.length}): ${names.join(', ')}`;
}

function partHead(title) {
    return [
        `# Code map — ${title}`,
        '',
        '<!-- Generated by `npm run map` (scripts/map.mjs, decisions/0311). Do not edit: change the code and regenerate. -->',
        '',
        'Index and how to read it: [../map.md](../map.md).',
    ];
}

/** Which http files (controllers, APIs, middleware) import each module. */
function httpImportersOf(modules) {
    const importers = new Map();
    for (const m of modules.values()) {
        if (!m.rel.startsWith('server/src/http/')) continue;
        for (const imp of m.imports) {
            if (!importers.has(imp)) importers.set(imp, new Set());
            importers.get(imp).add(short(m.rel).replace(/^http\//, ''));
        }
    }
    return importers;
}

/** Which controllers render each Inertia page. */
function renderersOf(modules) {
    const renderers = new Map();
    for (const m of modules.values()) for (const p of m.pages) {
        if (!renderers.has(p)) renderers.set(p, []);
        renderers.get(p).push(short(m.rel).replace(/^http\//, ''));
    }
    return renderers;
}

const INDEX_HEAD = [
    '# Ortho Clinic — code map',
    '',
    '<!-- Generated by `npm run map` (scripts/map.mjs, decisions/0311) from the code. Do not edit by hand: change the',
    '     module\'s header block or exports and regenerate. `npm test` fails while these files are out of date. -->',
    '',
    'The first place to look for where to change something. This page lists every area and its modules; the',
    'linked parts have one line per module: `path — first sentence of its header block. Exports: names.` Grep',
    'them (`grep -n "lab" docs/map/*.md`). In [domain](map/domain.md) `← http:` names the controllers and APIs',
    'that import a module; in [http](map/http.md) each controller lists its route names (from',
    'server/src/http/routes.ts; `a.{b,c}` = `a.b, a.c`) and the Inertia pages it renders; in [client](map/client.md)',
    'each page names the controllers that render it. Paths are under server/src or client/src. The rules every',
    'change follows are in DEVELOPING.md, the narrative guide in README.md, the current state in progress.md.',
];

/** Builds every map file: Map of repo-relative path → text. */
function buildMap() {
    const serverFiles = sourceFiles('server/src').filter((f) => !f.startsWith('server/src/kit/'));
    const clientFiles = sourceFiles('client/src');
    const sharedFiles = sourceFiles('shared');
    const modules = readModules([...serverFiles, ...clientFiles, ...sharedFiles]);
    const httpImporters = httpImportersOf(modules);
    const renderers = renderersOf(modules);
    const routesByFile = groupBy(namedRoutes('server/src/http/routes.ts'), (r) => r.file);
    const routesOf = (f) => (routesByFile.get(f) ?? []).map((r) => r.name);

    const index = [...INDEX_HEAD, '', '## Server domain (business rules by area) — [map/domain.md](map/domain.md)', ''];
    const domainPart = partHead('server domain');
    const domain = serverFiles.filter((f) => f.startsWith('server/src/domain/'));
    for (const [area, files] of groupBy(domain, (f) => f.split('/')[3].replace(/\.ts$/, ''))) {
        const heading = `domain/${area}`;
        index.push(indexLine(heading, files, 'domain.md', heading, `server/src/${heading}`));
        domainPart.push('', `## ${heading}`, '');
        for (const f of files) {
            const users = httpImporters.get(f);
            domainPart.push(moduleLine(modules.get(f), users ? `← http: ${[...users].sort().join(', ')}` : ''));
        }
    }

    const http = serverFiles.filter((f) => f.startsWith('server/src/http/'));
    const controllers = http.filter((f) => f.startsWith('server/src/http/controllers/'));
    const plumbing = http.filter((f) => !f.startsWith('server/src/http/controllers/'));
    const rest = serverFiles.filter((f) => !/^server\/src\/(domain|http)\//.test(f));
    index.push('', '## Server http, lib and entry points — [map/http.md](map/http.md)', '');
    index.push(indexLine('controllers', controllers, 'http.md', 'Controllers, routes and pages'));
    index.push(indexLine('router, middleware and signed APIs', plumbing, 'http.md', 'Router, middleware and signed APIs', 'server/src/http'));
    index.push(indexLine('lib, db and entry points', rest, 'http.md', 'Lib, db and entry points', 'server/src'));

    const httpPart = partHead('server http, lib and entry points');
    httpPart.push('', '## Controllers, routes and pages', '');
    for (const f of controllers) {
        const m = modules.get(f);
        const own = routesOf(f);
        const extra = [own.length ? `Routes: ${compactRouteNames(own)}.` : '', m.pages.length ? `Pages: ${m.pages.join(', ')}.` : ''];
        // A controller's exports are its handlers, already named by its routes.
        httpPart.push(moduleLine({ ...m, exports: [] }, extra.filter(Boolean).join(' ')));
    }
    httpPart.push('', '## Router, middleware and signed APIs', '');
    for (const f of plumbing) {
        const own = routesOf(f);
        httpPart.push(moduleLine(modules.get(f), own.length ? `Routes: ${compactRouteNames(own)}.` : ''));
    }
    const inline = routesOf('inline');
    if (inline.length) httpPart.push(`- (inline handlers in routes.ts) Routes: ${compactRouteNames(inline)}.`);
    httpPart.push('', '## Lib, db and entry points', '');
    for (const f of rest) httpPart.push(moduleLine(modules.get(f)));
    httpPart.push('- `kit/` — a byte-for-byte copy of Ortho Core\'s kit; never edited here (see docs/DEVELOPING.md).');

    const pages = clientFiles.filter((f) => f.startsWith('client/src/Pages/'));
    const others = clientFiles.filter((f) => !f.startsWith('client/src/Pages/'));
    index.push('', '## Client and shared — [map/client.md](map/client.md)', '');
    for (const [dir, files] of groupBy(pages, (f) => path.posix.dirname(f).replace(/^client\/src\//, ''))) {
        index.push(indexLine(dir, files, 'client.md', 'Pages'));
    }
    for (const [dir, files] of groupBy(others, (f) => path.posix.dirname(f).replace(/^client\/src\/?/, '') || 'src')) {
        index.push(indexLine(dir, files, 'client.md', 'Components, layouts and lib'));
    }
    index.push(indexLine('shared', sharedFiles, 'client.md', 'Shared (server and client)'));

    const clientPart = partHead('client and shared');
    clientPart.push('', '## Pages', '', 'Page name = path under client/src/Pages; `←` the controllers that render it.', '');
    for (const f of pages) {
        const m = modules.get(f);
        const by = renderers.get(f.replace(/^client\/src\/Pages\//, '').replace(/\.tsx?$/, ''));
        // Every page exports its component as default; only the extra exports say something.
        clientPart.push(moduleLine({ ...m, exports: m.exports.filter((e) => e !== 'default') }, by ? `← ${by.sort().join(', ')}` : ''));
    }
    clientPart.push('', '## Components, layouts and lib', '');
    for (const f of others) clientPart.push(moduleLine(modules.get(f)));
    clientPart.push('', '## Shared (server and client)', '', 'Imported as `@shared/*` on the client.', '');
    for (const f of sharedFiles) clientPart.push(moduleLine(modules.get(f)));

    const ops = { deploy: opsFiles('deploy'), scripts: opsFiles('scripts'), e2e: opsFiles('e2e') };
    index.push('', '## Deploy, scripts and browser scenarios — [map/ops.md](map/ops.md)', '');
    const opsPart = partHead('deploy, scripts and browser scenarios');
    for (const [dir, files] of Object.entries(ops)) {
        index.push(indexLine(`${dir}/`, files, 'ops.md', dir, dir));
        opsPart.push('', `## ${dir}`, '', ...opsLines(files));
    }

    const migrations = migrationsSection();
    const decisions = decisionsSection();
    index.push('', '## Schema and decisions — [map/history.md](map/history.md)', '');
    index.push(`- [Migrations](map/history.md#migrations) (${migrations.length}, server/migrations): number and first comment line; newest ${migrations.at(-1).slice(2, 6)}.`);
    index.push(`- [Decisions](map/history.md#decisions) (${decisions.length}, docs/decisions): number and title; newest ${decisions.at(-1).slice(2, 6)}.`);
    const historyPart = partHead('migrations and decisions');
    historyPart.push('', '## Migrations', '', 'server/migrations, each with its first comment line.', '', ...migrations);
    historyPart.push('', '## Decisions', '', 'docs/decisions, each with its title.', '', ...decisions);

    const missing = [...modules.values()].filter((m) => !m.sentence).map((m) => m.rel);
    index.push('', `## Missing headers (${missing.length} modules without a header block; server/test/map.test.ts fails while any is listed)`, '');
    for (const [dir, files] of groupBy(missing, (f) => path.posix.dirname(f))) {
        index.push(`- ${dir}: ${files.map((f) => path.posix.basename(f)).join(', ')}`);
    }

    const text = (lines) => `${lines.join('\n')}\n`;
    return new Map([
        ['docs/map.md', text(index)],
        ['docs/map/domain.md', text(domainPart)],
        ['docs/map/http.md', text(httpPart)],
        ['docs/map/client.md', text(clientPart)],
        ['docs/map/ops.md', text(opsPart)],
        ['docs/map/history.md', text(historyPart)],
    ]);
}

/** Map files that differ from what the code gives, plus leftovers in docs/map/ that are no longer made. */
function staleFiles(files, existing) {
    const differs = [...files]
        .filter(([rel, text]) => !fs.existsSync(path.join(ROOT, rel)) || fs.readFileSync(path.join(ROOT, rel), 'utf8') !== text)
        .map(([rel]) => rel);
    return [...differs, ...existing.filter((rel) => !files.has(rel))];
}

const files = buildMap();
const existing = fs.existsSync(PARTS_DIR) ? fs.readdirSync(PARTS_DIR).map((name) => `docs/map/${name}`) : [];
if (process.argv.includes('--check')) {
    const stale = staleFiles(files, existing);
    if (stale.length > 0) {
        console.error(`Out of date: ${stale.join(', ')}. Run \`npm run map\` and commit the result.`);
        process.exit(1);
    }
    console.log('docs/map.md and docs/map/ are up to date.');
} else {
    fs.mkdirSync(PARTS_DIR, { recursive: true });
    for (const rel of existing) if (!files.has(rel)) fs.rmSync(path.join(ROOT, rel));
    for (const [rel, text] of files) {
        fs.writeFileSync(path.join(ROOT, rel), text);
        console.log(`${rel}: ${text.split('\n').length - 1} lines, ${Math.round(text.length / 1024)} KB`);
    }
}
