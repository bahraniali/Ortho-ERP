#!/usr/bin/env node
/**
 * Writes a release's `release-requires.json` (decisions/0041): which versions of the other Ortho
 * apps must already run before Ortho Core installs this release. Core reads it from the package
 * or from the `releases/<version>/` folder and refuses an install whose requirements are not met,
 * offering «نصب به ترتیب» instead.
 *
 *   node scripts/release-requires.mjs <source json> <version> <out file> [<base version>]
 *
 * The source is the repository's root `release-requires.json` without `version`: the version is
 * package.json's, filled in here so the two can never disagree. Shape (Core's contract, Core
 * docs/integrations/updates.md):
 *   { "format": 1, "app": "clinic", "version": "0.5.0", "requires": { "core": "0.4.0" } }
 * `requires` maps an app slug to the lowest version that must run (plain x.y.z, no ranges).
 * A release built without its libraries («بستهٔ سبک», decisions/0222) also names the clinic itself:
 * `"clinic": "<base>"`, the release that brought the libraries it reuses, which must run (or have
 * run) here first. Only build-release.sh adds it (the 4th argument); the root file never names the clinic.
 *
 * Never: guess a requirement, accept an unknown slug or a range (Core would refuse the package).
 * Node built-ins only: build-release.sh runs it before dependencies are installed.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The Ortho apps Core knows by slug (Core's catalog). */
const SLUGS = new Set(['core', 'clinic', 'lab', 'my', 'space', 'ortho_ir', 'smile']);
const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RELEASE_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$/;
const APP = 'clinic';

/**
 * The checked file for `version`. Throws with a sentence for the build log when the source is
 * not the contract's shape.
 */
export function releaseRequires(source, version, base = version) {
    if (!RELEASE_VERSION.test(version)) throw new Error(`bad version: ${version}`);
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('release-requires.json is not a JSON object');
    if (source.format !== 1) throw new Error('release-requires.json: format must be 1');
    if (source.app !== APP) throw new Error(`release-requires.json: app must be "${APP}"`);
    const requires = source.requires ?? {};
    if (typeof requires !== 'object' || Array.isArray(requires)) throw new Error('release-requires.json: requires must be an object');
    for (const [slug, min] of Object.entries(requires)) {
        if (!SLUGS.has(slug) || slug === APP) throw new Error(`release-requires.json: unknown or own app "${slug}"`);
        if (typeof min !== 'string' || !SEMVER.test(min)) throw new Error(`release-requires.json: ${slug} needs a plain x.y.z version, not "${min}"`);
    }
    if (base !== version) {
        if (!SEMVER.test(base)) throw new Error(`the base version must be a plain x.y.z version, not "${base}"`);
        return { format: 1, app: APP, version, requires: { ...requires, [APP]: base } };
    }
    return { format: 1, app: APP, version, requires };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [from, version, out, base] = process.argv.slice(2);
    if (!from || !version || !out) {
        console.error('usage: node scripts/release-requires.mjs <source json> <version> <out file> [<base version>]');
        process.exit(2);
    }
    try {
        const file = releaseRequires(JSON.parse(fs.readFileSync(from, 'utf8')), version, base || version);
        fs.writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
    } catch (e) {
        console.error(`!! ${e instanceof Error ? e.message : e}`);
        process.exit(1);
    }
}
