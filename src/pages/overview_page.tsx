/**
 * Dashboard — what is running, and what ran in the last 24 hours (PLAN-dashboard.md).
 *
 * Data: one `POST /v1/overview/get` (BFF composes Core per org). A run is running (or waiting for people) or done;
 * a finished run completed, failed or was cancelled. Two counts — Running and Finished · last 24h — and one table of
 * those runs, sortable, filtered by realm (in Core, so the counts are exact) and by status (here). The view (all orgs
 * / one org) comes from the switcher via `?org=`; the realm and status filters live in `?realm=` and `?status=`.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ChevronDown, ChevronUp, CircleHelp, RefreshCw, ShieldAlert } from 'lucide-react';
import {
	realm_label,
	relative_time,
	run_href,
	scope_overview,
	use_overview,
	type Overview_data,
	type Overview_org,
	type Overview_run,
	type Overview_run_status,
} from '@/lib/overview';
import { realm_path } from '@/lib/realm_url';
import { use_view_scope } from '@/lib/view_scope';
import { KIND_STRIPE } from '@/components/graphite/g_kinds';
import { Graphite_shell, Org_chip } from '@/components/graphite/graphite_shell';

function plural(n: number, one: string, many = `${one}s`): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** "45s", "12m", "1h 5m", "2d 3h". */
export function duration_text(ms: number | null): string {
	if (ms == null || ms < 0) return '—';
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
	const d = Math.floor(h / 24);
	return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/* ------------------------------------------------------------------ */
/* Status                                                              */
/* ------------------------------------------------------------------ */

const LIVE: ReadonlySet<Overview_run_status> = new Set(['running', 'waiting']);

/** What the table shows: every run, the live ones, every ended one, or one outcome. */
export type Status_filter = 'all' | 'running' | 'finished' | 'completed' | 'failed' | 'cancelled';
const STATUS_FILTERS: ReadonlyArray<{ id: Status_filter; label: string }> = [
	{ id: 'all', label: 'All' },
	{ id: 'running', label: 'Running' },
	{ id: 'finished', label: 'Finished' },
	{ id: 'completed', label: 'Completed' },
	{ id: 'failed', label: 'Failed' },
	{ id: 'cancelled', label: 'Cancelled' },
];

function matches(run: Overview_run, f: Status_filter): boolean {
	if (f === 'all') return true;
	if (f === 'running') return LIVE.has(run.status);
	if (f === 'finished') return !LIVE.has(run.status);
	return run.status === f;
}

const STATUS_LOOK: Record<Overview_run_status, { label: string; mark: string; color: string }> = {
	running: { label: 'running', mark: '', color: 'var(--g-ok)' },
	waiting: { label: 'waiting', mark: '⏸', color: 'var(--g-warn-text)' },
	completed: { label: 'completed', mark: '✓', color: 'var(--g-ok)' },
	failed: { label: 'failed', mark: '✗', color: 'var(--g-bad)' },
	cancelled: { label: 'cancelled', mark: '⊘', color: 'var(--g-ink-3)' },
};

function Status_cell({ status }: { status: Overview_run_status }) {
	const look = STATUS_LOOK[status];
	return (
		<span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold" style={{ color: look.color }} data-testid={`status-${status}`}>
			{look.mark ? <span aria-hidden>{look.mark}</span> : null}
			{look.label}
		</span>
	);
}

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

type Sort_key = 'status' | 'run' | 'team' | 'realm' | 'phase' | 'started' | 'duration';
type Sort = { key: Sort_key; dir: 'asc' | 'desc' } | null;

const STATUS_ORDER: Record<Overview_run_status, number> = { running: 0, waiting: 1, failed: 2, cancelled: 3, completed: 4 };

function duration_ms(r: Overview_run, now: number): number | null {
	if (r.started_at == null) return null;
	return (r.ended_at ?? now) - r.started_at;
}

function sort_value(r: Overview_run, key: Sort_key, now: number): string | number {
	switch (key) {
		case 'status': return STATUS_ORDER[r.status];
		case 'run': return r.title.toLowerCase();
		case 'team': return (r.team ?? '').toLowerCase();
		case 'realm': return (r.realm_slug ?? '').toLowerCase();
		case 'phase': return (r.phase ?? '').toLowerCase();
		case 'started': return r.started_at ?? 0;
		case 'duration': return duration_ms(r, now) ?? -1;
	}
}

/** The rows in the chosen order; with no choice, as the server sent them (live first, then newest ended). */
export function sort_runs(runs: Overview_run[], sort: Sort, now: number): Overview_run[] {
	if (!sort) return runs;
	const dir = sort.dir === 'asc' ? 1 : -1;
	return runs
		.map((r, i) => ({ r, i, v: sort_value(r, sort.key, now) }))
		.sort((a, b) => (a.v < b.v ? -dir : a.v > b.v ? dir : a.i - b.i))
		.map((x) => x.r);
}

/** Text columns sort A→Z first; times, durations and status start with the most notable. */
const FIRST_DIR: Record<Sort_key, 'asc' | 'desc'> = { status: 'asc', run: 'asc', team: 'asc', realm: 'asc', phase: 'asc', started: 'desc', duration: 'desc' };

/* ------------------------------------------------------------------ */
/* Counts                                                              */
/* ------------------------------------------------------------------ */

function Stat({ label, tone, testid, children, on_click, active }: { label: string; tone: string; testid: string; children: React.ReactNode; on_click: () => void; active: boolean }) {
	return (
		<div className={`relative overflow-hidden rounded-[10px] border bg-[var(--g-panel)] px-4 py-3.5 ${active ? 'border-[var(--g-acc)]' : 'border-[var(--g-line)]'}`} data-testid={testid}>
			<span aria-hidden className="absolute inset-y-0 left-0 w-[2px]" style={{ background: tone }} />
			<button type="button" onClick={on_click} className="text-left" aria-pressed={active}>
				<span className="block text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--g-ink-3)]">{label}</span>
			</button>
			{children}
		</div>
	);
}

function Big_number({ value, on_click, label }: { value: number; on_click: () => void; label: string }) {
	return (
		<button type="button" onClick={on_click} aria-label={label} className="g-mono mt-1 block text-[28px] font-medium leading-tight tracking-[-0.02em] hover:underline">
			{value}
		</button>
	);
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function Skeleton() {
	return (
		<div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
			<div className="grid grid-cols-2 gap-3.5">
				{[0, 1].map((i) => <div key={i} className="h-[104px] animate-pulse rounded-[10px] bg-[var(--g-panel)]" />)}
			</div>
			<div className="h-[320px] animate-pulse rounded-[10px] bg-[var(--g-panel)]" />
		</div>
	);
}

function Empty_no_realms() {
	return (
		<div className="mx-auto mt-10 max-w-[520px] rounded-xl border border-[var(--g-line)] bg-[var(--g-panel)] p-8 text-center">
			<CircleHelp aria-hidden className="mx-auto h-8 w-8 text-[var(--g-ink-3)]" />
			<h2 className="mt-3 text-[18px] font-semibold">You don’t have any realms yet</h2>
			<p className="mt-2 text-[13.5px] text-[var(--g-ink-3)]">
				A realm is where your daemons, teams and runs live. Create one, or ask an admin to invite you to theirs.
			</p>
			<div className="mt-5 flex justify-center gap-2">
				<Link to="/realms" className="rounded-lg bg-[var(--g-acc)] px-4 py-2 text-[13px] font-semibold text-[var(--g-on-acc)]">Create a realm</Link>
				<Link to="/getting-started" className="rounded-lg border border-[var(--g-line)] px-4 py-2 text-[13px] font-semibold">Getting started</Link>
			</div>
		</div>
	);
}

/** Ticks every few seconds so live durations move. */
function use_now(every_ms = 5_000): number {
	const [now, set_now] = useState(() => Date.now());
	useEffect(() => {
		const t = setInterval(() => set_now(Date.now()), every_ms);
		return () => clearInterval(t);
	}, [every_ms]);
	return now;
}

function Header_cell({ id, label, sort, on_sort, className = '' }: { id: Sort_key; label: string; sort: Sort; on_sort: (k: Sort_key) => void; className?: string }) {
	const on = sort?.key === id;
	return (
		<th scope="col" className={`px-3 py-2 text-left text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--g-ink-3)] ${className}`} aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
			<button type="button" onClick={() => on_sort(id)} className="inline-flex items-center gap-1 hover:text-[var(--g-ink)]" data-testid={`sort-${id}`}>
				{label}
				{on ? (sort!.dir === 'asc' ? <ChevronUp aria-hidden className="h-3 w-3" /> : <ChevronDown aria-hidden className="h-3 w-3" />) : null}
			</button>
		</th>
	);
}

export function Overview_view({ data, realm_id, on_realm }: { data: Overview_data; realm_id: string | null; on_realm: (id: string | null) => void }) {
	// The view comes from the switcher (URL); this page never filters orgs on its own.
	const scope = use_view_scope(data);
	const view_org = scope.kind === 'org' ? scope.org : null;
	const view = useMemo(() => scope_overview(data, view_org?.id ?? null), [data, view_org]);
	const multi_org = data.orgs.length > 1;
	const show_org = multi_org && !view_org;
	const org_by_id = useMemo(() => new Map(data.orgs.map((o) => [o.id, o] as const)), [data.orgs]);

	const [search, set_search] = useSearchParams();
	const status = (STATUS_FILTERS.find((f) => f.id === search.get('status'))?.id ?? 'all') as Status_filter;
	const set_status = (f: Status_filter) => {
		const next = new URLSearchParams(search);
		if (f === 'all') next.delete('status'); else next.set('status', f);
		set_search(next, { replace: true });
	};
	const [sort, set_sort] = useState<Sort>(null);
	const on_sort = (key: Sort_key) => set_sort((s) => (s?.key === key ? (s.dir === FIRST_DIR[key] ? { key, dir: FIRST_DIR[key] === 'asc' ? 'desc' : 'asc' } : null) : { key, dir: FIRST_DIR[key] }));
	const now = use_now();

	const realms = useMemo(() => view.orgs.flatMap((o) => o.realms.map((r) => ({ r, org: o })))
		.sort((a, b) => realm_label(a.r).localeCompare(realm_label(b.r))), [view.orgs]);
	const realm = realm_id ? realms.find((x) => x.r.id === realm_id) ?? null : null;

	const t = view.totals;
	const live_realms = new Set(view.runs.filter((r) => LIVE.has(r.status)).map((r) => r.realm_id).filter(Boolean)).size;
	const rows = sort_runs(view.runs.filter((r) => matches(r, status)), sort, now);
	const total = t.running + t.ended_24h;
	const all_runs_href = realm ? `${realm_path(realm.r.org_slug, realm.r.slug)}/runs` : '/runs';

	if (data.totals.realms === 0 && !data.partial) return <Empty_no_realms />;

	return (
		<div className="flex flex-col gap-[18px]">
			<h1 className="sr-only">Dashboard</h1>
			{view.partial ? (
				<div role="status" className="flex items-center gap-2 rounded-[10px] border border-[var(--g-bad-line)] bg-[var(--g-bad-soft)] px-3.5 py-2.5 text-[13px]">
					<ShieldAlert aria-hidden className="h-4 w-4 text-[var(--g-bad)]" />
					Some data couldn’t be loaded. Numbers below cover only what loaded.
				</div>
			) : null}

			<div className="grid gap-3.5 sm:grid-cols-2">
				<Stat label="Running" tone={KIND_STRIPE.run} testid="stat-running" on_click={() => set_status('running')} active={status === 'running'}>
					<Big_number value={t.running} on_click={() => set_status('running')} label={`Show the ${plural(t.running, 'running run')}`} />
					<div className="mt-0.5 text-[11.5px] text-[var(--g-ink-3)]">{t.running ? `in ${plural(live_realms, 'realm')}` : 'nothing running'}</div>
				</Stat>
				<Stat label="Finished · last 24h" tone="var(--g-ok)" testid="stat-finished" on_click={() => set_status('finished')} active={['finished', 'completed', 'failed', 'cancelled'].includes(status)}>
					<Big_number value={t.ended_24h} on_click={() => set_status('finished')} label={`Show the ${plural(t.ended_24h, 'finished run')}`} />
					<div className="mt-0.5 flex flex-wrap gap-x-2 text-[11.5px] text-[var(--g-ink-3)]">
						<button type="button" onClick={() => set_status('completed')} className="hover:underline" data-testid="count-completed">{t.completed_24h} completed</button>
						<span aria-hidden>·</span>
						<button type="button" onClick={() => set_status('failed')} className={`hover:underline ${t.failed_24h ? 'text-[var(--g-bad)]' : ''}`} data-testid="count-failed">{t.failed_24h} failed</button>
						<span aria-hidden>·</span>
						<button type="button" onClick={() => set_status('cancelled')} className="hover:underline" data-testid="count-cancelled">{t.cancelled_24h} cancelled</button>
					</div>
				</Stat>
			</div>

			<section className="overflow-hidden rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]" aria-labelledby="runs-h" data-testid="runs-table">
				<div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--g-line)] px-4 py-3">
					<h2 id="runs-h" className="text-[15px] font-semibold">Runs</h2>
					<span className="text-[12px] text-[var(--g-ink-3)]">running and last 24h</span>
					<div className="ml-auto flex flex-wrap items-center gap-2">
						<label className="flex items-center gap-1.5 text-[12px] text-[var(--g-ink-3)]">
							Realm
							<select value={realm_id ?? ''} onChange={(e) => on_realm(e.target.value || null)} className="max-w-[200px] rounded-md border border-[var(--g-line)] bg-[var(--g-panel)] px-2 py-1 text-[12.5px] text-[var(--g-ink)]" data-testid="filter-realm">
								<option value="">All</option>
								{realms.map(({ r, org }) => <option key={r.id} value={r.id}>{show_org ? `${org.display_name || org.slug} › ` : ''}{realm_label(r)}</option>)}
							</select>
						</label>
						<label className="flex items-center gap-1.5 text-[12px] text-[var(--g-ink-3)]">
							Status
							<select value={status} onChange={(e) => set_status(e.target.value as Status_filter)} className="rounded-md border border-[var(--g-line)] bg-[var(--g-panel)] px-2 py-1 text-[12.5px] text-[var(--g-ink)]" data-testid="filter-status">
								{STATUS_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
							</select>
						</label>
					</div>
				</div>

				{rows.length === 0 ? (
					<p className="px-4 py-6 text-[13px] text-[var(--g-ink-3)]" data-testid="runs-empty">
						{view.runs.length === 0 ? 'Nothing running and nothing finished in the last 24 hours.' : 'No runs match this filter.'}
					</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-[13px]">
							<thead className="border-b border-[var(--g-line-2)]">
								<tr>
									<th scope="col" className="w-[22px] pl-4 pr-0"><span className="sr-only">Live</span></th>
									<Header_cell id="run" label="Run" sort={sort} on_sort={on_sort} />
									<Header_cell id="team" label="Team" sort={sort} on_sort={on_sort} className="hidden md:table-cell" />
									<Header_cell id="realm" label="Realm" sort={sort} on_sort={on_sort} className="hidden sm:table-cell" />
									<Header_cell id="phase" label="Phase" sort={sort} on_sort={on_sort} className="hidden lg:table-cell" />
									<Header_cell id="started" label="Started" sort={sort} on_sort={on_sort} className="hidden md:table-cell" />
									<Header_cell id="duration" label="Duration" sort={sort} on_sort={on_sort} />
									<Header_cell id="status" label="Status" sort={sort} on_sort={on_sort} />
								</tr>
							</thead>
							<tbody>
								{rows.map((r) => (
									<Run_row key={`${r.org_id}:${r.run_id}`} run={r} now={now} org={show_org ? org_by_id.get(r.org_id) : undefined} />
								))}
							</tbody>
						</table>
					</div>
				)}

				<div className="flex items-center gap-2 border-t border-[var(--g-line-2)] px-4 py-2.5 text-[12px] text-[var(--g-ink-3)]">
					{total > view.runs.length ? <span data-testid="runs-capped">Showing {view.runs.length} of {total}</span> : null}
					<Link to={all_runs_href} className="ml-auto font-semibold text-[var(--g-acc)] hover:underline">View all runs →</Link>
				</div>
			</section>
		</div>
	);
}

function Run_row({ run, now, org }: { run: Overview_run; now: number; org?: Overview_org }) {
	const href = run_href(run);
	const navigate = useNavigate();
	const cell = 'px-3 py-2.5 align-middle';
	// The whole row opens the run; the run's name is the link for keyboards and screen readers.
	const go = (e: React.MouseEvent) => {
		if ((e.target as HTMLElement).closest('a')) return;
		void navigate(href);
	};
	return (
		<tr className="cursor-pointer border-b border-[var(--g-line-2)] last:border-b-0 hover:bg-[var(--g-soft)]" onClick={go} data-testid={`run-${run.run_id}`}>
			<td className="w-[22px] pl-4 pr-0 align-middle">
				{/* A running run's dot fades in and out (still for people who ask for less motion); a waiting one's holds. */}
				{LIVE.has(run.status) ? (
					<span
						aria-label={run.status === 'running' ? 'Running' : 'Live, waiting'}
						role="img"
						className={`block h-2 w-2 rounded-full bg-[var(--g-ok)] shadow-[0_0_0_3px_var(--g-ok-soft)] ${run.status === 'running' ? 'motion-safe:animate-pulse' : ''}`}
						data-testid="live-dot"
						data-pulse={run.status === 'running' ? 'true' : 'false'}
					/>
				) : null}
			</td>
			<td className={`${cell} max-w-[260px]`}>
				<Link to={href} className="block truncate font-semibold hover:underline">{run.title}</Link>
			</td>
			<td className={`${cell} hidden max-w-[220px] truncate text-[12.5px] text-[var(--g-ink-2)] md:table-cell`}>{run.team ?? '—'}</td>
			<td className={`${cell} hidden sm:table-cell`}>
				{run.realm_slug ? (
					<span className="g-mono inline-flex items-center gap-1.5 rounded border border-[var(--g-line-2)] bg-[var(--g-soft)] px-1.5 py-px text-[11px] text-[var(--g-ink-2)]" title={`${run.org_slug} › ${run.realm_slug}`}>
						{org ? <Org_chip org={org} size={13} /> : null}
						{run.realm_slug}
					</span>
				) : '—'}
			</td>
			<td className={`${cell} g-mono hidden text-[12px] text-[var(--g-ink-2)] lg:table-cell`}>{run.phase ?? '—'}</td>
			<td className={`${cell} hidden whitespace-nowrap text-[12px] text-[var(--g-ink-3)] md:table-cell`} title={run.started_at ? new Date(run.started_at).toLocaleString() : undefined}>{relative_time(run.started_at, now) || '—'}</td>
			<td className={`${cell} g-mono whitespace-nowrap text-[12px]`}>{duration_text(duration_ms(run, now))}</td>
			<td className={cell}><Status_cell status={run.status} /></td>
		</tr>
	);
}

export function Component() {
	const [search, set_search] = useSearchParams();
	const realm_id = search.get('realm');
	const overview = use_overview(undefined, { realm_id });
	const data = overview.data;
	const on_realm = (id: string | null) => {
		const next = new URLSearchParams(search);
		if (id) next.set('realm', id); else next.delete('realm');
		set_search(next, { replace: true });
	};

	return (
		<Graphite_shell
			data={data}
			title="Dashboard"
			actions={
				<button
					type="button"
					onClick={() => void overview.reload()}
					className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--g-line)] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]"
					aria-label="Refresh"
					title="Refresh"
				>
					<RefreshCw className="h-3.5 w-3.5" />
				</button>
			}
		>
			<div className="px-4 py-6 sm:px-7">
				{overview.status === 'error' && data ? (
					<p role="status" className="mb-3 text-[12px] text-[var(--g-warn-text)]">Showing the last loaded data — {overview.error}</p>
				) : null}
				{overview.status === 'loading' ? <Skeleton /> : null}
				{overview.status === 'error' && !data ? (
					<div role="alert" className="mx-auto mt-10 max-w-[460px] rounded-xl border border-[var(--g-bad-line)] bg-[var(--g-bad-soft)] p-6 text-center">
						<p className="text-[14px] font-semibold">Couldn’t load your dashboard</p>
						<p className="mt-1 text-[13px] text-[var(--g-ink-3)]">{overview.error}</p>
						<button type="button" onClick={() => void overview.reload()} className="mt-4 rounded-lg border border-[var(--g-line)] px-4 py-1.5 text-[13px] font-semibold">
							Try again
						</button>
					</div>
				) : null}
				{data ? <Overview_view data={data} realm_id={realm_id} on_realm={on_realm} /> : null}
			</div>
		</Graphite_shell>
	);
}
