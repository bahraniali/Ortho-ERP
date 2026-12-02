/**
 * A picker for a place in «درخت درمان» (decisions/0207): each category with its path, in tree order. Shared
 * by the treatments tree and a treatment's page.
 */

/** One category of the tree as the server sends it (domain/services/categories.ts `categoryTree`). */
export interface Category { id: number; parent_id: number | null; name: string; branch: string; depth: number; path: string[] }

/** A category picker that shows each category with its path, in tree order. */
export default function CategorySelect({ categories, value, onChange, allowTop = false, exclude = new Set<number>(), maxDepth }: { categories: Category[]; value: number | null; onChange: (v: number | null) => void; allowTop?: boolean; exclude?: Set<number>; maxDepth?: number }) {
    return (
        <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
            {allowTop && <option value="">سطح اول</option>}
            {categories.filter((c) => !exclude.has(c.id) && (maxDepth === undefined || c.depth <= maxDepth)).map((c) => <option key={c.id} value={c.id}>{c.path.join(' ← ')}</option>)}
        </select>
    );
}

