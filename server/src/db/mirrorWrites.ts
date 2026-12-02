/**
 * The database-level half of mirror mode (decisions/0364, contract §10.5): on a cloud mirror no code path may
 * write a table the clinic server sends it, because the clinic server is the only writer and the next change it
 * pushes would silently overwrite (or contradict) whatever the mirror wrote itself.
 *
 * Responsible for: a Kysely plugin, installed on every connection made by `createDb`, that refuses an INSERT,
 * REPLACE, UPDATE or DELETE built with the query builder on a captured table while this server is a mirror.
 * Rules it guarantees:
 * - mirror-local tables (sessions, one-time codes, nonces, heartbeats, sync bookkeeping, the command queue: the
 *   `SYNC_EXCLUDED_TABLES` list) stay writable, so sign-in, the sync receiver and the command queue work;
 * - raw SQL (`sql\`…\``) is not inspected: the paths that must write captured tables on a mirror (migrations,
 *   `applyChanges`, the snapshot) use raw SQL; domain code writes with the builder. A replication path that
 *   uses the builder runs inside `asReplication`;
 * - on a writer (standalone, primary, cloud) the plugin only checks one in-memory flag and passes everything.
 * Never: rewrite a query, or let a refused write through silently: a refusal throws `MirrorWriteRefused`, which
 * the app answers as 423 with MIRROR_BANNER.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { KyselyPlugin, OperationNode, PluginTransformQueryArgs, PluginTransformResultArgs, QueryResult, RootOperationNode, UnknownRow } from 'kysely';
import { isMirror } from '../domain/edition/edition.js';
import { SYNC_EXCLUDED_TABLES } from '../domain/sync/tables.js';
import { HttpError } from '../lib/errors.js';

/** The words a mirror shows on every page that writes and answers every refused write with (contract §10.5). */
export const MIRROR_BANNER = 'این نسخه آینهٔ مطب است؛ تغییرها به مطب فرستاده می‌شوند';

/** A write a mirror may not make. 423 Locked: the resource is there, but this copy cannot change it. */
export class MirrorWriteRefused extends HttpError {
    constructor(readonly table: string) {
        super(423, MIRROR_BANNER);
        this.name = 'MirrorWriteRefused';
    }
}

const replication = new AsyncLocalStorage<true>();

/**
 * Runs `fn` as replication: builder writes to captured tables are allowed inside it on a mirror. Only for code
 * that copies the clinic server's rows (sync receiver, snapshot, handover); never around a domain function.
 */
export function asReplication<T>(fn: () => T): T {
    return replication.run(true, fn);
}

/** Every table a write node targets (the target sub-tree only: a subquery that reads other tables is fine). */
function targetTables(node: RootOperationNode): string[] {
    let target: OperationNode | undefined;
    if (node.kind === 'InsertQueryNode') target = node.into;
    else if (node.kind === 'UpdateQueryNode') target = node.table;
    else if (node.kind === 'DeleteQueryNode') target = node.from;
    if (!target) return [];
    const names: string[] = [];
    const walk = (n: unknown): void => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.forEach(walk);
        const o = n as { kind?: string; table?: { identifier?: { name?: string } } };
        if (o.kind === 'TableNode' && o.table?.identifier?.name) return void names.push(o.table.identifier.name);
        Object.values(o).forEach(walk);
    };
    walk(target);
    return names;
}

/** Throws `MirrorWriteRefused` when `node` writes a captured table on a mirror outside replication. */
export function checkMirrorWrite(node: RootOperationNode): void {
    if (!isMirror() || replication.getStore()) return;
    const captured = targetTables(node).find((t) => !SYNC_EXCLUDED_TABLES.has(t));
    if (captured) throw new MirrorWriteRefused(captured);
}

/** The plugin `createDb` installs; see the module header. */
export const mirrorWritePlugin: KyselyPlugin = {
    transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
        checkMirrorWrite(args.node);
        return args.node;
    },
    async transformResult(args: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
        return args.result;
    },
};
