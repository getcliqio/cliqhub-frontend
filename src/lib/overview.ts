/**
 * Cross-org overview — one BFF call (`POST /v1/overview/get`).
 *
 * The BFF fans out to Core per org (orgs/get → dashboard/summary +
 * dashboard/realms). The browser never combines Core calls itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthFetch } from '@/lib/auth_context';
import { INBOX_SEEN_EVENT, read_inbox_seen, type Inbox_summary } from '@/lib/inbox';
import type { Org_status } from '@/lib/admin';

/** The dashboard's counts (PLAN-dashboard.md): live runs, and runs that ended in the last 24 hours by outcome. */
export interface Overview_counts {
	running: number;
	ended_24h: number;
	completed_24h: number;
	failed_24h: number;
	cancelled_24h: number;
}

export interface Overview_realm {
	id: string;
	slug: string;
	name: string;
	org_id: string;
	org_slug: string;
	last_activity_at: number | null;
	daemons: { online: number; stale: number; offline: number; total: number };
	active_runs: number;
	awaiting_input: number;
	/** What you may do here (view < operate < admin); null when Core didn't say. Optional for older BFFs. */
	level?: 'view' | 'operate' | 'admin' | null;
}

/**
 * A realm's daemons in words: "3 online", "3 online · 1 offline", or "no daemons".
 * Online is what matters (capacity); daemons that come and go aren't a ratio of a fixed fleet.
 */
export function daemon_summary(d: { online: number; stale: number; offline: number; total: number }): string {
	if (d.total === 0) return 'no daemons';
	const down = d.stale + d.offline;
	return down ? `${d.online} online · ${down} offline` : `${d.online} online`;
}

/** What people call a realm: its name (e.g. "measureone-sdlc"); the slug only when it has none. */
export function realm_label(r: Pick<Overview_realm, 'slug' | 'name'>): string {
	return r.name?.trim() || r.slug;
}

export interface Overview_org {
	id: string;
	slug: string;
	display_name: string;
	role: string;
	/** Your effective org permissions (owners hold all); null when Core didn't say. Optional for older BFFs. */
	permissions?: string[] | null;
	/** The org's lifecycle state (`waiting_for_owner` until its owner accepts). */
	org_status: Org_status;
	status: 'ok' | 'error';
	error: string | null;
	counts: Overview_counts;
	realms: Overview_realm[];
}

/** A run's status on the dashboard: live (running, or waiting for people), or how it ended. */
export type Overview_run_status = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

/** One row of the dashboard's runs table. */
export interface Overview_run {
	run_id: string;
	title: string;
	org_id: string;
	org_slug: string;
	realm_id: string | null;
	realm_slug: string | null;
	team: string | null;
	status: Overview_run_status;
	/** Where a live run is, or where a failed or cancelled one stopped. */
	phase: string | null;
	started_at: number | null;
	/** null while live. */
	ended_at: number | null;
}

export interface Overview_data {
	orgs: Overview_org[];
	totals: Overview_counts & { orgs: number; realms: number };
	/** Live runs first (newest started), then runs that ended in the last 24 hours (newest ended); at most 100. */
	runs: Overview_run[];
	/** How many runs there are in all (live and ended in 24 hours). */
	runs_total: number;
	partial: boolean;
	/** Bell summary (newest in-app notifications). Absent on older BFFs. */
	inbox?: Inbox_summary;
}

export const OVERVIEW_REFRESH_MS = 30_000;

/** Fired when something changed the overview's counts (a Hug answered): every overview reloads. */
export const OVERVIEW_STALE_EVENT = 'cliq:overview-stale';
/**
 * When to reload after {@link OVERVIEW_STALE_EVENT}: now, then again while the change settles — an
 * answered Hug stays open until its requester closes it through cliqd, usually a few seconds later.
 */
export const OVERVIEW_STALE_RELOAD_MS = [0, 3_000, 10_000] as const;

/** Tell every mounted overview (the nav's HUG count among them) to reload. */
export function mark_overview_stale(): void {
	try { window.dispatchEvent(new CustomEvent(OVERVIEW_STALE_EVENT)); } catch { /* no window */ }
}

type State =
	| { status: 'loading'; data: null; error: null }
	| { status: 'ready'; data: Overview_data; error: null }
	| { status: 'error'; data: Overview_data | null; error: string };

function message_of(body: unknown, fallback: string): string {
	const err = (body as { error?: unknown } | null)?.error;
	if (typeof err === 'string') return err;
	if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
		return (err as { message: string }).message;
	}
	return fallback;
}

/**
 * Loads the overview and refreshes it in the background. A failed refresh
 * keeps the last good data on screen and exposes the error. `realm_id` narrows the dashboard's counts and runs to one
 * realm (the orgs and realms listed stay all of them).
 */
export function use_overview(refresh_ms: number = OVERVIEW_REFRESH_MS, opts: { realm_id?: string | null } = {}) {
	const realm_id = opts.realm_id ?? null;
	const auth_fetch = useAuthFetch();
	const [state, set_state] = useState<State>({ status: 'loading', data: null, error: null });
	const last_good = useRef<Overview_data | null>(null);

	const load = useCallback(async () => {
		try {
			const seen = read_inbox_seen();
			const res = await auth_fetch('/v1/overview/get', { method: 'POST', body: JSON.stringify({ ...(seen ? { inbox_seen_ms: seen } : {}), ...(realm_id ? { realm_id } : {}) }) });
			const body = await res.json().catch(() => null);
			if (!res.ok || !body?.ok) {
				set_state({ status: 'error', data: last_good.current, error: message_of(body, 'Could not load your overview.') });
				return;
			}
			last_good.current = body.data as Overview_data;
			set_state({ status: 'ready', data: body.data as Overview_data, error: null });
		} catch {
			set_state({ status: 'error', data: last_good.current, error: 'Network error — check your connection.' });
		}
	}, [auth_fetch, realm_id]);

	useEffect(() => {
		void load();
		// Opening the inbox or the bell resets the count — refresh right away.
		const on_seen = () => void load();
		window.addEventListener(INBOX_SEEN_EVENT, on_seen);
		const pending: Array<ReturnType<typeof setTimeout>> = [];
		const on_stale = () => { for (const ms of OVERVIEW_STALE_RELOAD_MS) pending.push(setTimeout(() => void load(), ms)); };
		window.addEventListener(OVERVIEW_STALE_EVENT, on_stale);
		const t = refresh_ms > 0 ? setInterval(() => void load(), refresh_ms) : null;
		return () => {
			window.removeEventListener(INBOX_SEEN_EVENT, on_seen);
			window.removeEventListener(OVERVIEW_STALE_EVENT, on_stale);
			for (const p of pending) clearTimeout(p);
			if (t) clearInterval(t);
		};
	}, [load, refresh_ms]);

	return { ...state, reload: load };
}

/** Filter the overview to one org without another request (all data is already loaded). */
export function scope_overview(data: Overview_data, org_id: string | null): Overview_data {
	if (!org_id) return data;
	const orgs = data.orgs.filter((o) => o.id === org_id);
	const ok = orgs.filter((o) => o.status === 'ok');
	const c = ok[0]?.counts;
	const counts: Overview_counts = {
		running: c?.running ?? 0,
		ended_24h: c?.ended_24h ?? 0,
		completed_24h: c?.completed_24h ?? 0,
		failed_24h: c?.failed_24h ?? 0,
		cancelled_24h: c?.cancelled_24h ?? 0,
	};
	return {
		orgs,
		totals: { ...counts, orgs: orgs.length, realms: ok.reduce((n, o) => n + o.realms.length, 0) },
		runs: data.runs.filter((r) => r.org_id === org_id),
		runs_total: counts.running + counts.ended_24h,
		inbox: data.inbox,
		partial: orgs.some((o) => o.status === 'error'),
	};
}

/** In-app link to a run on the dashboard. */
export function run_href(run: Pick<Overview_run, 'run_id' | 'org_slug' | 'realm_slug'>): string {
	const run_id = encodeURIComponent(run.run_id);
	if (run.realm_slug) return `/o/${run.org_slug}/realms/${run.realm_slug}/runs/${run_id}`;
	return `/runs/${run_id}`;
}

export function relative_time(ms: number | null, now: number = Date.now()): string {
	if (!ms) return '';
	const s = Math.max(0, Math.round((now - ms) / 1000));
	if (s < 60) return 'just now';
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 48) return `${h}h ago`;
	return `${Math.round(h / 24)}d ago`;
}
