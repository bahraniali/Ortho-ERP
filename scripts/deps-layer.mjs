#!/usr/bin/env node
/**
 * The identity of a release's libraries («لایهٔ کتابخانه‌ها», decisions/0222): one hash over every
 * package npm installed into the release's server/node_modules (path, version, integrity, from npm's
 * own node_modules/.package-lock.json), the layer format below, Node's major version and the
 * platform. Two releases with the same hash can run on the same node_modules, so a release whose
 * libraries did not change ships without them and the server reuses the ones it already has.
 *
 *   node scripts/deps-layer.mjs <node_modules folder>      prints the hash
 *
 * Bump LAYER_FORMAT whenever build-release.sh changes what it removes from node_modules: the same
 * packages pruned differently are not the same layer.
 * Never: read anything but .package-lock.json; Node built-ins only.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** What build-release.sh does to node_modules after npm install (1: decisions/0221's pruning). */
export const LAYER_FORMAT = 1;

/**
 * The hash of the libraries in `nodeModules`. Throws when npm's hidden lockfile is missing, since
 * without it two different trees could not be told apart.
 */
export function depsHash(nodeModules, { node = process.versions.node, platform = `${process.platform}-${process.arch}` } = {}) {
    const lock = JSON.parse(fs.readFileSync(path.join(nodeModules, '.package-lock.json'), 'utf8'));
    const lines = Object.entries(lock.packages ?? {})
        .map(([p, info]) => `${p}\t${info.version ?? ''}\t${info.integrity ?? ''}`)
        .sort();
    const header = [`layer:${LAYER_FORMAT}`, `node:${node.split('.')[0]}`, `platform:${platform}`];
    return crypto.createHash('sha256').update([...header, ...lines].join('\n')).digest('hex');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const dir = process.argv[2];
    if (!dir) {
        console.error('usage: node scripts/deps-layer.mjs <node_modules folder>');
        process.exit(2);
    }
    try {
        console.log(depsHash(dir));
    } catch (e) {
        console.error(`!! ${e instanceof Error ? e.message : e}`);
        process.exit(1);
    }
}
