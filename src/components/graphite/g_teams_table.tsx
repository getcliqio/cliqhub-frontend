/**
 * The one teams table, shared by Build › Teams (the org's Teams list) and Realm › Teams: a search box, the
 * table (Team column first, then the page's own columns), the empty and loading states, and the pager.
 * A parent team (one that starts sub-teams) gets a "N sub-teams" button in its Team cell that opens its
 * sub-team tree in a popover, read from the tree the page's BFF read already returns.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronDown, Search } from 'lucide-react';
import type { Team_tree_node } from '@/lib/team_page';
import { Sort_th, type Table_sort } from '@/components/graphite/g_sort';
import { ROW_OPENS, use_row_open } from '@/components/graphite/g_row';
import { Team_tree } from '@/components/graphite/g_team_tree';

/** A search box that writes its query after a pause (the page keeps the query, e.g. in `?q=`). */
export function Teams_search({ q, on_search, placeholder = 'Search teams by name or description…' }: { q: string; on_search: (q: string | null) => void; placeholder?: string }) {
	const [draft, set_draft] = useState(q);
	// The URL can change under us (back button, a tab): follow it.
	useEffect(() => { set_draft(q); }, [q]);
	useEffect(() => {
		const t = setTimeout(() => { if (draft.trim() !== q) on_search(draft.trim() || null); }, 300);
		return () => clearTimeout(t);
	}, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
	return (
		<span className="flex h-8 w-[300px] max-w-full items-center gap-2 rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 focus-within:border-[var(--g-acc-line)]">
			<Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--g-ink-3)]" />
			<input aria-label="Search teams" value={draft} onChange={(e) => set_draft(e.target.value)} placeholder={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--g-ink)] outline-none" />
		</span>
	);
}

/** The tree node for a team (`@scope/slug`) with its sub-teams: the first place it appears with children. */
export function find_tree_node(nodes: readonly Team_tree_node[] | null | undefined, label: string): Team_tree_node | null {
	if (!nodes) return null;
	let leaf: Team_tree_node | null = null;
	const walk = (list: readonly Team_tree_node[]): Team_tree_node | null => {
		for (const n of list) {
			if (n.label === label) { if (n.children.length) return n; leaf ??= n; }
			const hit = n.cycle ? null : walk(n.children);
			if (hit) return hit;
		}
		return null;
	};
	return walk(nodes) ?? leaf;
}

/** How many teams a tree node starts, at any depth (a team reached twice counts twice: it runs twice). */
function count_nodes(nodes: readonly Team_tree_node[]): number {
	return nodes.reduce((n, c) => n + 1 + count_nodes(c.children), 0);
}

/** "N sub-teams ▾" on a parent team: its sub-team tree in a popover (what a run of it will start). */
export function Sub_teams_button({ node, href }: { node: Team_tree_node | null; href: (label: string) => string | null }) {
	const [open, set_open] = useState(false);
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (!open) return;
		const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) set_open(false); };
		const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') set_open(false); };
		document.addEventListener('mousedown', down);
		document.addEventListener('keydown', esc);
		return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', esc); };
	}, [open]);
	if (!node || !node.children.length) return null;
	const direct = node.children.length;
	const total = count_nodes(node.children);
	return (
		<span ref={ref} className="relative inline-flex" data-row-skip>
			<button type="button" aria-expanded={open} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); set_open((v) => !v); }}
				title="The sub-teams a run of this team starts"
				className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--g-line)] px-2 py-0.5 text-[11px] text-[var(--g-ink-2,var(--g-ink))] hover:bg-[var(--g-soft)]" data-testid="sub-teams-button">
				{direct} sub-team{direct === 1 ? '' : 's'}<ChevronDown aria-hidden className="h-3 w-3" />
			</button>
			{open ? (
				<div role="dialog" aria-label={`Sub-teams of ${node.label}`} onClick={(e) => e.stopPropagation()}
					className="absolute left-0 top-full z-40 mt-1.5 max-h-[360px] w-[380px] max-w-[80vw] overflow-auto rounded-[10px] border border-[var(--g-line-strong)] bg-[var(--g-pop)] text-left font-normal shadow-[var(--g-pop-shadow)]" data-testid="sub-teams-popover">
					<p className="border-b border-[var(--g-line)] px-3.5 py-2 text-[12px] text-[var(--g-ink-3)]">
						A run of <span className="font-semibold text-[var(--g-ink)]">{node.label}</span> starts {total === direct ? `${direct} sub-team${direct === 1 ? '' : 's'}` : `${direct} sub-team${direct === 1 ? '' : 's'} (${total} in all)`}:
					</p>
					<Team_tree nodes={node.children} href={href} />
				</div>
			) : null}
		</span>
	);
}

/** The Team cell: name (a link), scope or version, badges, the sub-teams button; description and notes under it. */
export function Team_cell({ name, href, after, badges, description, notes, avatar }: {
	name: string;
	href: string | null;
	/** Right after the name: `@scope`, `· version`. */
	after?: ReactNode;
	badges?: ReactNode;
	description?: string | null;
	notes?: ReactNode;
	avatar?: ReactNode;
}) {
	return (
		<div className="flex items-center gap-3">
			{avatar}
			<div className="min-w-0">
				<span className="flex min-w-0 flex-wrap items-center gap-1.5">
					{href ? <Link to={href} onClick={(e) => e.stopPropagation()} className="truncate text-[13px] font-semibold text-[var(--g-ink)] hover:underline">{name}</Link> : <span className="truncate text-[13px] font-semibold">{name}</span>}
					{after}
					{badges}
				</span>
				{description ? <span className="line-clamp-2 text-[12px] text-[var(--g-ink-3)]" data-testid="team-description">{description}</span> : null}
				{notes}
			</div>
		</div>
	);
}

export interface Teams_col<T> {
	id: string;
	head: ReactNode;
	/** Sortable by the BFF under this key. */
	sort_key?: string;
	th_class?: string;
	td_class?: string;
	title?: string;
	cell: (r: T) => ReactNode;
}

const TH = 'px-4 py-2.5 font-semibold';

/** The table: Team first, then `cols`; empty and loading states; the pager when there is more than a page. */
export function Teams_table<T>({ rows, row_key, row_href, row_testid, team, cols, sort, loading, empty, page }: {
	rows: readonly T[] | null;
	row_key: (r: T) => string;
	row_href: (r: T) => string | null;
	row_testid?: (r: T) => string;
	/** The Team column's cell. */
	team: (r: T) => ReactNode;
	cols: Array<Teams_col<T>>;
	/** Sorting (the Team column sorts by `team_key`). */
	sort?: { cols: Table_sort; team_key: string };
	loading: boolean;
	empty: ReactNode;
	page?: { total: number; offset: number; limit: number; on_page: (n: number) => void };
}) {
	const row = use_row_open();
	const from = page && page.total ? page.offset + 1 : 0;
	const to = page ? Math.min(page.offset + page.limit, page.total) : 0;
	const at = page ? Math.floor(page.offset / Math.max(1, page.limit)) : 0;
	return (
		<div className="rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]" data-testid="teams-table">
			{loading ? <div className="h-[360px] animate-pulse" aria-busy="true" aria-label="Loading teams" /> : null}
			{rows && rows.length === 0 ? <div className="px-4 py-12 text-center text-[13px] text-[var(--g-ink-3)]">{empty}</div> : null}
			{rows && rows.length ? (
				<table className="w-full text-left text-[12.5px]">
					<thead>
						<tr className="border-b border-[var(--g-line)] text-[10.5px] uppercase tracking-[0.07em] text-[var(--g-ink-3)]">
							{sort ? <Sort_th sort={sort.cols} k={sort.team_key} className={TH}>Team</Sort_th> : <th className={TH}>Team</th>}
							{cols.map((c) => c.sort_key && sort
								? <Sort_th key={c.id} sort={sort.cols} k={c.sort_key} className={`${TH} ${c.th_class ?? ''}`} title={c.title}>{c.head}</Sort_th>
								: <th key={c.id} className={`${TH} ${c.th_class ?? ''}`} title={c.title}>{c.head}</th>)}
						</tr>
					</thead>
					<tbody>
						{rows.map((r) => {
							const to_href = row_href(r);
							return (
								<tr key={row_key(r)} {...row({ to: to_href })} className={`border-b border-[var(--g-line-2)] last:border-b-0 ${to_href ? ROW_OPENS : ''}`} data-testid={row_testid?.(r)}>
									<td className="max-w-[520px] px-4 py-2.5">{team(r)}</td>
									{cols.map((c) => <td key={c.id} className={`px-4 py-2.5 ${c.td_class ?? ''}`}>{c.cell(r)}</td>)}
								</tr>
							);
						})}
					</tbody>
				</table>
			) : null}
			{page && page.total > page.limit ? (
				<div className="flex items-center justify-end gap-2 border-t border-[var(--g-line)] px-4 py-2.5 text-[12px] text-[var(--g-ink-3)]">
					<span>{from}–{to} of {page.total}</span>
					<button type="button" aria-label="Previous page" disabled={at === 0} onClick={() => page.on_page(at - 1)} className="grid h-7 w-7 place-items-center rounded-md border border-[var(--g-line)] disabled:opacity-40">‹</button>
					<button type="button" aria-label="Next page" disabled={to >= page.total} onClick={() => page.on_page(at + 1)} className="grid h-7 w-7 place-items-center rounded-md border border-[var(--g-line)] disabled:opacity-40">›</button>
				</div>
			) : null}
		</div>
	);
}
