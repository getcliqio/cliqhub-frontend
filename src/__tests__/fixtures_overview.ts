import type { Overview_data, Overview_org, Overview_realm, Overview_counts, Overview_run } from '@/lib/overview';

export const ORG_A = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '22222222-2222-4222-8222-222222222222';

export function counts(over: Partial<Overview_counts> = {}): Overview_counts {
	return { running: 0, ended_24h: 0, completed_24h: 0, failed_24h: 0, cancelled_24h: 0, ...over };
}

export function realm(over: Partial<Overview_realm> & { id: string; slug: string; org_id: string; org_slug: string }): Overview_realm {
	return {
		name: over.slug,
		last_activity_at: 1,
		daemons: { online: 1, stale: 0, offline: 0, total: 1 },
		active_runs: 0,
		awaiting_input: 0,
		...over,
	};
}

/** A run row on the dashboard (measureone › prod-us unless overridden). */
export function run(over: Partial<Overview_run> & { run_id: string }): Overview_run {
	return {
		title: over.run_id, org_id: ORG_A, org_slug: 'measureone', realm_id: 'r-prod', realm_slug: 'prod-us', team: '@cliq/feature-dev-js',
		status: 'running', phase: 'build', started_at: Date.now() - 60_000 * 14, ended_at: null, ...over,
	};
}

export function org(over: Partial<Overview_org> & { id: string; slug: string }): Overview_org {
	return { display_name: over.slug, role: 'member', org_status: 'active', status: 'ok', error: null, counts: counts(), realms: [], ...over };
}

/** Two orgs: measureone (owner, 2 realms) and acme-labs (member, 1 realm). */
export function multi_org_overview(): Overview_data {
	const m1 = org({
		id: ORG_A, slug: 'measureone', display_name: 'MeasureOne', role: 'owner',
		counts: counts({ running: 2, ended_24h: 12, completed_24h: 9, failed_24h: 2, cancelled_24h: 1 }),
		realms: [
			realm({ id: 'r-prod', slug: 'prod-us', org_id: ORG_A, org_slug: 'measureone', daemons: { online: 5, stale: 0, offline: 1, total: 6 }, active_runs: 3, awaiting_input: 1 }),
			realm({ id: 'r-stage', slug: 'staging', org_id: ORG_A, org_slug: 'measureone' }),
		],
	});
	const acme = org({
		id: ORG_B, slug: 'acme-labs', display_name: 'Acme Labs', role: 'member',
		counts: counts({ ended_24h: 1, completed_24h: 1 }),
		realms: [realm({ id: 'r-sand', slug: 'sandbox', org_id: ORG_B, org_slug: 'acme-labs' })],
	});
	return {
		orgs: [m1, acme],
		totals: { ...counts({ running: 2, ended_24h: 13, completed_24h: 10, failed_24h: 2, cancelled_24h: 1 }), orgs: 2, realms: 3 },
		runs: [
			run({ run_id: 'run-1843', title: 'PROJ-491 · Webhook signing' }),
			run({ run_id: 'run-1850', title: 'Nightly review', status: 'waiting', phase: 'human-review', started_at: Date.now() - 60_000 * 30 }),
			run({ run_id: 'run-1801', title: 'Parser build', status: 'completed', phase: null, started_at: Date.now() - 3_600_000 * 3, ended_at: Date.now() - 3_600_000 * 2 }),
			run({ run_id: 'run-1799', title: 'Lint fix', status: 'failed', phase: 'ask', started_at: Date.now() - 3_600_000 * 5, ended_at: Date.now() - 3_600_000 * 5 + 60_000 }),
			run({ run_id: 'run-7', title: 'Sandbox try', org_id: ORG_B, org_slug: 'acme-labs', realm_id: 'r-sand', realm_slug: 'sandbox', status: 'cancelled', phase: 'plan', started_at: Date.now() - 3_600_000 * 6, ended_at: Date.now() - 3_600_000 * 6 + 540_000 }),
		],
		runs_total: 15,
		partial: false,
	};
}

export function single_org_overview(): Overview_data {
	const d = multi_org_overview();
	const only = d.orgs[0];
	return {
		orgs: [only],
		totals: { ...only.counts, orgs: 1, realms: only.realms.length },
		runs: d.runs.filter((r) => r.org_id === only.id),
		runs_total: only.counts.running + only.counts.ended_24h,
		partial: false,
	};
}

/** Getting-started progress used by the shell footer in page tests. */
export function gs_progress(done_count = 2) {
	return {
		cli: { done: done_count > 0 }, daemon: { done: done_count > 1, online: 1, total: 1, realm: { org_slug: 'measureone', slug: 'prod-us' } },
		team: { done: done_count > 2, realm: null }, run: { done: done_count > 3, run_id: null, realm: null },
		realm: { org_slug: 'measureone', slug: 'prod-us' }, done_count, total: 4, partial: false,
	};
}

/** Answer the shell's getting-started read; everything else falls through. */
export function gs_response(url: unknown): Response | null {
	return String(url) === '/v1/getting_started/get' ? new Response(JSON.stringify({ ok: true, data: gs_progress() })) : null;
}
