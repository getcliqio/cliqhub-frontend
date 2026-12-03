/**
 * Realm › Runs (Graphite). One `POST /v1/realm_runs/get` per page: the BFF
 * resolves the realm, asks Core for one filtered page and the chip counts.
 * Filters live in the URL (?state=&range=&q=&page=; ?team= from team pages)
 * so links and refresh keep them.
 *
 * Columns: Run · Team (with the version it ran) · State (a run waiting for input or with a review
 * pending shows "Needs you", from the BFF) · Started (· took) · Daemon (its name, from the BFF).
 */
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { Team_avatar } from '@/pages/teams/teams_graphite_page';
import { use_overview, relative_time } from '@/lib/overview';
import { use_bff_read } from '@/lib/use_bff_read';
import { run_href } from '@/lib/realm_inbox';
import { duration, nest_runs, RANGE_MS, type Realm_run_row, type Realm_runs_data, type Run_range, type Run_state_filter, type Origin_filter } from '@/lib/realm_runs';
import { Graphite_shell } from '@/components/graphite/graphite_shell';
import { Sort_th, use_table_sort } from '@/components/graphite/g_sort';
import { Realm_nav } from '@/components/graphite/realm_nav';
import { State_pill } from '@/components/graphite/g_status';
import { Blocking_error } from '@/pages/realm/realm_inbox_page';
import { ROW_OPENS, use_row_open } from '@/components/graphite/g_row';
import { Person } from '@/components/graphite/g_person';

/** The runs list without a sort param: newest started first. */
export const DEFAULT_RUNS_SORT = { by: 'started_at', dir: 'desc' } as const;
export const RUNS_PAGE_SIZE = 25;
export const RUNS_REFRESH_MS = 20_000;

const STATES: Array<{ id: Run_state_filter | null; label: string; count?: keyof Realm_runs_data['counts'] }> = [
	{ id: null, label: 'All', count: 'all' },
	{ id: 'running', label: 'Running', count: 'running' },
	{ id: 'awaiting_input', label: 'Needs input', count: 'awaiting_input' },
	{ id: 'failed', label: 'Failed · 7d', count: 'failed_7d' },
	{ id: 'completed', label: 'Completed' },
	{ id: 'cancelled', label: 'Cancelled' },
];

/** Origin filter chips: All (no filter), Hub, Local (cli). */
const ORIGINS: Array<{ id: Origin_filter | null; label: string }> = [
	{ id: null, label: 'All' },
	{ id: 'hub', label: 'Hub' },
	{ id: 'cli', label: 'Local' },
];

const PILL = (on: boolean) => `inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12.5px] ${on ? 'border-[var(--g-acc-line)] bg-[var(--g-acc-soft)] text-[var(--g-ink)]' : 'border-[var(--g-line)] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]'}`;
const INPUT = 'h-8 rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 text-[12.5px] text-[var(--g-ink)] outline-none focus:border-[var(--g-acc-line)]';

function parse_state(v: string | null): Run_state_filter | null {
	return v === 'running' || v === 'awaiting_input' || v === 'failed' || v === 'completed' || v === 'cancelled' ? v : null;
}
function parse_range(v: string | null): Run_range | null {
	return v === '24h' || v === '7d' || v === '30d' ? v : null;
}
/** Parse ?origin= into a valid Origin_filter or null (= show all). */
function parse_origin(v: string | null): Origin_filter | null {
	return v === 'cli' || v === 'hub' ? v : null;
}

export function Component() {
	const row = use_row_open();
	const { org = '', slug = '' } = useParams();
	/** Main runs whose sub-team rows are folded away. */
	const [collapsed, set_collapsed] = useState<Set<string>>(new Set());
	const toggle = (id: string) => set_collapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
	const hidden_under = (r: Realm_run_row) => {
		const by_id = new Map((data?.items ?? []).map((x) => [x.run_id, x]));
		for (let p = r.parent?.run_id, hops = 0; p && hops < 5; p = by_id.get(p)?.parent?.run_id, hops++) if (collapsed.has(p)) return true;
		return false;
	};
	const overview = use_overview();
	const [search, set_search] = useSearchParams();
	const state = parse_state(search.get('state'));
	// "Failed" means the last 7 days unless a range is picked (matches the chip count).
	const range = parse_range(search.get('range')) ?? (state === 'failed' ? '7d' : null);
	const origin = parse_origin(search.get('origin'));
	// `?team=` comes from team pages; Core's run search also matches the team label.
	const q = search.get('q') ?? search.get('team') ?? '';
	const page = Math.max(0, Number(search.get('page') ?? 0) || 0);
	const [draft, set_draft] = useState(q);
	// Round "since" to the minute so polling doesn't change the request every tick.
	const [since_base] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);

	const set_param = (k: string, v: string | null, keep_page = false) => set_search((prev) => {
		const p = new URLSearchParams(prev);
		if (v === null || v === '') p.delete(k); else p.set(k, v);
		if (k === 'q') p.delete('team');
		if (!keep_page) p.delete('page');
		return p;
	}, { replace: true });

	useEffect(() => { const t = setTimeout(() => { if (draft.trim() !== q) set_param('q', draft.trim() || null); }, 300); return () => clearTimeout(t); }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

	// Sorted by Core (runs/get sort_by), so it is right across pages; default = newest started first. Core's own
	// default is last updated (a column this table doesn't show), so the default is always sent.
	const sort = use_table_sort({ keys: ['run_name', 'state', 'team', 'started_at', 'last_updated_at'], default_sort: DEFAULT_RUNS_SORT, first_dir: { started_at: 'desc', last_updated_at: 'desc' } });
	const sort_body = 'sort_by' in sort.body ? sort.body : { sort_by: DEFAULT_RUNS_SORT.by, sort_dir: DEFAULT_RUNS_SORT.dir };
	const body: Record<string, unknown> | null = org && slug ? {
		org_slug: org, slug, limit: RUNS_PAGE_SIZE, offset: page * RUNS_PAGE_SIZE,
		...(state ? { state } : {}), ...(q ? { q } : {}), ...(origin ? { origin } : {}), ...sort_body, ...(range ? { since_ms: since_base - RANGE_MS[range] } : {}),
	} : null;
	const read = use_bff_read<Realm_runs_data>('/v1/realm_runs/get', body, { refresh_ms: RUNS_REFRESH_MS, fallback_error: 'Could not load runs.' });
	const data = read.data;
	const cols = sort.with_sortable(data?.sortable);
	const realm_id = data?.realm.id ?? null;
	const sidebar_realm = overview.data?.orgs.flatMap((o) => o.realms).find((r) => r.id === realm_id) ?? null;
	const from = data && data.total ? data.offset + 1 : 0;
	const to = data ? Math.min(data.offset + data.limit, data.total) : 0;

	return (
		<Graphite_shell
			data={overview.data}
			current_realm_id={realm_id}
			title="Runs"
			actions={
				<button type="button" onClick={() => void read.reload()} aria-label="Refresh" title="Refresh" className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--g-line)] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]">
					<RefreshCw className="h-3.5 w-3.5" />
				</button>
			}
		>
			<Realm_nav org_slug={org} slug={slug} realm={sidebar_realm}>
			<div className="flex flex-col gap-4">
				{read.status === 'error' && !data ? (
					<Blocking_error http_status={read.http_status} code={read.code} error={read.error} on_retry={() => void read.reload()} what="realm" />
				) : (
					<>
						<div className="flex flex-wrap items-center gap-2">
							<div role="group" aria-label="State" className="flex flex-wrap gap-2">
								{STATES.map((s) => {
									const n = s.count && data ? data.counts[s.count] : null;
									return (
										<button key={s.label} type="button" aria-pressed={state === s.id} onClick={() => set_search((prev) => { const p = new URLSearchParams(prev); if (s.id) p.set('state', s.id); else p.delete('state'); p.delete('range'); p.delete('page'); return p; }, { replace: true })} className={PILL(state === s.id)}>
											{s.label}{n !== null && n !== undefined ? <span className="g-mono text-[11px] text-[var(--g-ink-3)]">{n.toLocaleString()}</span> : null}
										</button>
									);
								})}
							</div>
							{/* Origin filter: All / Hub / Local */}
							<div role="group" aria-label="Origin" className="flex gap-2">
								{ORIGINS.map((o) => (
									<button key={o.label} type="button" aria-pressed={origin === o.id} onClick={() => set_param('origin', o.id)} className={PILL(origin === o.id)}>
										{o.label}
									</button>
								))}
							</div>
							<select aria-label="Time range" value={range ?? ''} onChange={(e) => set_param('range', e.target.value || null)} className={`${INPUT} ml-2 w-[150px]`}>
								<option value="">Any time</option>
								<option value="24h">Last 24 hours</option>
								<option value="7d">Last 7 days</option>
								<option value="30d">Last 30 days</option>
							</select>
							<input aria-label="Search runs" value={draft} onChange={(e) => set_draft(e.target.value)} placeholder="Search run, ticket, team, id…" className={`${INPUT} ml-auto w-[260px]`} />
						</div>
						{read.status === 'error' && data ? <p role="status" className="text-[12px] text-[var(--g-warn-text)]">Showing the last loaded page — {read.error}</p> : null}
						{data?.partial ? <p role="status" className="text-[12px] text-[var(--g-ink-3)]">Some counts couldn’t be loaded.</p> : null}
						<div className="overflow-hidden rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]">
							{read.status === 'loading' ? <div className="h-[420px] animate-pulse" aria-busy="true" aria-label="Loading runs" /> : null}
							{data && data.items.length === 0 ? (
								<p className="px-4 py-12 text-center text-[13px] text-[var(--g-ink-3)]">{q || state || range || origin ? 'No runs match these filters.' : 'No runs in this realm yet.'}</p>
							) : null}
							{data && data.items.length ? (
								<table className="w-full text-left text-[12.5px]">
									<thead>
										<tr className="border-b border-[var(--g-line)] text-[10.5px] uppercase tracking-[0.07em] text-[var(--g-ink-3)]">
											<Sort_th sort={cols} k="run_name" className="px-4 py-2.5 font-semibold">Run</Sort_th>
											<Sort_th sort={cols} k="team" className="px-4 py-2.5 font-semibold">Team</Sort_th>
											<Sort_th sort={cols} k="state" className="px-4 py-2.5 font-semibold">State</Sort_th>
											<th className="px-4 py-2.5 font-semibold">Started by</th>
											<Sort_th sort={cols} k="started_at" className="px-4 py-2.5 font-semibold">Started</Sort_th>
											<th className="px-4 py-2.5 font-semibold">Daemon</th>
										</tr>
									</thead>
									<tbody>
										{nest_runs(data.items).filter((n) => !hidden_under(n.row)).map(({ row: r, depth, subs, parent_on_page }) => {
											const href = run_href(org, slug, r.run_id);
											const short = (r.team ?? '').replace(/^@[^/]+\//, '');
											return (
												<tr key={r.run_id} {...row({ to: href })} className={`border-b border-[var(--g-line-2)] last:border-b-0 ${ROW_OPENS} ${depth ? 'bg-[var(--g-panel-2,transparent)]' : ''}`} data-testid={`run-${r.run_id}`}>
													<td className="max-w-[340px] px-4 py-2.5" style={depth ? { paddingLeft: `${16 + depth * 20}px` } : undefined}>
														<span className="flex min-w-0 items-center gap-1.5">
															{subs ? (
																<button type="button" aria-expanded={!collapsed.has(r.run_id)} aria-label={`${collapsed.has(r.run_id) ? 'Show' : 'Hide'} sub-team runs of ${r.run_name || r.run_id}`} onClick={(e) => { e.stopPropagation(); toggle(r.run_id); }} className="text-[11px] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]">{collapsed.has(r.run_id) ? '▸' : '▾'}</button>
															) : null}
															{depth ? <span aria-hidden className="text-[var(--g-ink-3)]">↳</span> : null}
															{depth && r.parent?.phase ? <span className="g-mono shrink-0 text-[11.5px] text-[var(--g-ink-3)]">{r.parent.phase} ›</span> : null}
															<Link to={href} onClick={(e) => e.stopPropagation()} className="min-w-0 truncate text-[13px] font-semibold text-[var(--g-ink)] hover:underline">{r.parent && short ? short : r.run_name || r.run_id}</Link>
															{r.parent && short && r.run_name ? <span className="g-mono min-w-0 truncate text-[11.5px] text-[var(--g-ink-3)]">{r.run_name}</span> : null}
															{subs ? <span className="shrink-0 text-[11px] text-[var(--g-ink-3)]" data-testid="sub-count">{subs} sub-team{subs === 1 ? '' : 's'}</span> : null}
														</span>
														{r.parent && !parent_on_page ? (
															<span className="block truncate text-[11px] text-[var(--g-ink-3)]" data-testid="sub-team-of">
																sub-team of <Link to={run_href(org, slug, r.parent.run_id)} onClick={(e) => e.stopPropagation()} className="g-mono text-[var(--g-acc)] hover:underline">{r.parent.run_name || r.parent.run_id}</Link>{r.parent.phase ? <> › <span className="g-mono">{r.parent.phase}</span></> : null}
															</span>
														) : r.error && (r.state === 'failed' || r.state === 'crashed') ? <span className="g-mono block truncate text-[11px] text-[var(--g-bad)]">{r.error}</span> : <span className="g-mono block truncate text-[11px] text-[var(--g-ink-3)]">{r.run_id}</span>}
													</td>
													{/* Team with the version it ran, e.g. @cliq/hello-world · 2.0.0 */}
													<td className="g-mono max-w-[260px] px-4 py-2.5 text-[12px] text-[var(--g-ink-2)]" data-testid="cell-team">
														{/* The team's avatar, as on the Teams list (initials and colour from its name). */}
														<span className="flex min-w-0 items-center gap-2">
															{r.team ? <Team_avatar name={short || r.team} size={22} /> : null}
															<span className="truncate">{r.team ?? '—'}{r.version ? <span className="text-[var(--g-ink-3)]"> · {r.version}</span> : null}</span>
														</span>
													</td>
													{/* Needing you is a state of its own: an unanswered Hug for this run reached you. */}
													<td className="px-4 py-2.5" data-testid="cell-state">
														<State_pill state={r.state} />
														{r.state === 'running' && r.current_phase ? <span className="g-mono mt-0.5 block truncate text-[11px] text-[var(--g-ink-3)]">at {r.current_phase}</span> : null}
													</td>
													{/* Who started it; a sub-team run was started by its main run, not a person. */}
													<td className="max-w-[180px] px-4 py-2.5 text-[12px] text-[var(--g-ink-2)]" data-testid="cell-started-by">
														{r.started_by ? <Person p={r.started_by} /> : r.parent ? <span className="text-[var(--g-ink-3)]">main run</span> : <Person p={null} />}
													</td>
													<td className="whitespace-nowrap px-4 py-2.5 text-[var(--g-ink-2)]" title={r.started_at ? new Date(r.started_at).toLocaleString() : undefined}>
														{relative_time(r.started_at)}
														{/* A resumed run: when it last started again, and how long that try took (not the gap before it). */}
														{r.resumed_at ? <span className="block text-[11px] text-[var(--g-ink-3)]" data-testid="cell-resumed" title={new Date(r.resumed_at).toLocaleString()}>resumed {relative_time(r.resumed_at)}</span> : null}
														{r.state === 'running' || r.state === 'awaiting_input' ? null : <span className="g-mono block text-[11px] text-[var(--g-ink-3)]">{r.resumed_at ? 'last try took' : 'took'} {duration(r.resumed_at ?? r.started_at, r.completed_at ?? r.updated_at)}</span>}
													</td>
													<td className="max-w-[180px] truncate px-4 py-2.5 text-[12px] text-[var(--g-ink-2)]" title={r.daemon_id ?? undefined} data-testid="cell-daemon">{r.daemon_name ?? (r.daemon_id ? <span className="g-mono text-[var(--g-ink-3)]">{r.daemon_id.slice(0, 8)}</span> : '—')}</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							) : null}
							{data && data.total ? (
								<div className="flex items-center justify-end gap-2 border-t border-[var(--g-line)] px-4 py-2.5 text-[12px] text-[var(--g-ink-3)]">
									<span data-testid="runs-range">{from.toLocaleString()}–{to.toLocaleString()} of {data.total.toLocaleString()}</span>
									<button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => set_param('page', page - 1 ? String(page - 1) : null, true)} className="grid h-7 w-7 place-items-center rounded-md border border-[var(--g-line)] text-[var(--g-ink-2)] hover:bg-[var(--g-soft)] disabled:opacity-40">‹</button>
									<button type="button" aria-label="Next page" disabled={to >= data.total} onClick={() => set_param('page', String(page + 1), true)} className="grid h-7 w-7 place-items-center rounded-md border border-[var(--g-line)] text-[var(--g-ink-2)] hover:bg-[var(--g-soft)] disabled:opacity-40">›</button>
								</div>
							) : null}
						</div>
					</>
				)}
			</div>
			</Realm_nav>
		</Graphite_shell>
	);
}
