/** Graphite realm Runs — one BFF call per page, filters in the URL, paging. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { overview_for_realm } from './fixtures_realm';
import { gs_response } from './fixtures_overview';
import type { Realm_runs_data } from '@/lib/realm_runs';
import { duration } from '@/lib/realm_runs';

const auth = { user: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah', email: 's@x.com', role: 'user' as const, preferences: {} }, loading: false, logout: vi.fn(), acting_as: null, stop_act_as: vi.fn() };
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));

import { Component as RunsPage } from '@/pages/realm/realm_runs_page';

const now = Date.now();
function runs(over: Partial<Realm_runs_data> = {}): Realm_runs_data {
	return {
		realm: { id: 'r-prod', slug: 'prod-us', name: 'prod-us', org_slug: 'measureone' },
		items: [
			{ run_id: 'run-1', run_name: 'PROJ-491 · Webhook signing', team: '@cliq/feature-dev-js', state: 'running', current_phase: 'implement', daemon_id: 'mbp-1', started_at: now - 14 * 60_000, completed_at: null, updated_at: now, error: null, version: '3.2.1', origin: 'hub' },
			{ run_id: 'run-2', run_name: 'Nightly reconcile', team: '@measureone/recon', state: 'crashed', current_phase: 'match', daemon_id: 'ci-2', started_at: now - 3_600_000, completed_at: now - 1_800_000, updated_at: now - 1_800_000, error: 'LedgerTimeout', version: null, origin: 'cli' },
		],
		total: 60, offset: 0, limit: 25,
		counts: { all: 1284, running: 3, awaiting_input: 2, failed_7d: 4 },
		partial: false,
		...over,
	};
}

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }

function route_fetch(reply: (b: Record<string, unknown>) => { status?: number; body: unknown } = (b) => ({ body: { ok: true, data: runs({ offset: Number(b.offset) || 0 }) } })) {
	const calls: Array<Record<string, unknown>> = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
		const u = String(url);
		if (u === '/v1/overview/get') return new Response(JSON.stringify({ ok: true, data: overview_for_realm() }));
		if (u === '/v1/getting_started/get') return gs_response(u)!;
		if (u === '/v1/realm_runs/get') {
			const b = JSON.parse(String(init?.body));
			calls.push(b);
			const r = reply(b);
			return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
		}
		throw new Error(`unexpected ${u}`);
	});
	return calls;
}

function render_page(path = '/o/measureone/realms/prod-us/runs') {
	return render(
		<MemoryRouter initialEntries={[path]}>
			<Routes>
				<Route path="/o/:org/realms/:slug/runs" element={<><RunsPage /><Where /></>} />
				<Route path="*" element={<Where />} />
			</Routes>
		</MemoryRouter>,
	);
}

describe('Realm runs page', () => {
	afterEach(() => vi.restoreAllMocks());

	it('one call with realm + page; rows, counts, links', async () => {
		const calls = route_fetch();
		render_page();
		await screen.findByTestId('run-run-1');
		expect(calls).toEqual([{ org_slug: 'measureone', slug: 'prod-us', limit: 25, offset: 0, sort_by: 'started_at', sort_dir: 'desc' }]);
		expect(screen.getByRole('button', { name: /Running\s*3/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /All\s*1,284/ })).toHaveAttribute('aria-pressed', 'true');
		expect(within(screen.getByTestId('run-run-1')).getByRole('link', { name: 'PROJ-491 · Webhook signing' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-1');
		expect(within(screen.getByTestId('run-run-2')).getByText('LedgerTimeout')).toBeInTheDocument();
		expect(screen.getByTestId('runs-range')).toHaveTextContent('1–25 of 60');
		const nav = screen.getByRole('navigation', { name: 'Realm sections' });
		expect(within(nav).getByRole('link', { name: /^Runs/ })).toHaveAttribute('aria-current', 'page');
		// Inside a section the header doesn't offer Edit realm (only the realm's own page does).
		expect(screen.queryByRole('button', { name: 'Edit realm' })).toBeNull();
	});

	it('columns: Run, Team (with version), State (no "Needs you": getHugs has it, PLAN-gethugs-step6-ui-link.md), Started by, Started, Daemon (its name)', async () => {
		const base = runs().items[0];
		route_fetch(() => ({ body: { ok: true, data: runs({ items: [
			{ ...base, run_id: 'w1', run_name: 'waits', team: '@cliq/dev', version: '2.0.0', state: 'running', current_phase: 'human-review', daemon_id: 'd-123456789', daemon_name: 'mac-1', started_by: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah' } },
			{ ...base, run_id: 'w2', run_name: 'plain', team: '@cliq/dev', version: null, state: 'completed', daemon_id: 'd-abcdefghij', daemon_name: null, started_by: null },
		], total: 2 }) } }));
		render_page();
		const w1 = await screen.findByTestId('run-w1');
		expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.replace(/[↑↓⇅\s]+$/u, '').trim())).toEqual(['Run', 'Team', 'State', 'Started by', 'Started', 'Daemon']);
		// Who started it: initials + name; nobody known → "—".
		expect(within(w1).getByTestId('cell-started-by')).toHaveTextContent('SSSapan Shah');
		expect(within(screen.getByTestId('run-w2')).getByTestId('cell-started-by')).toHaveTextContent('—');
		expect(within(w1).getByTestId('cell-team')).toHaveTextContent('@cliq/dev · 2.0.0');
		expect(within(w1).getByTestId('cell-team').querySelector('[aria-hidden]')).toHaveTextContent('DE');
		expect(within(w1).getByTestId('cell-state')).toHaveTextContent(/at human-review$/);
		expect(within(w1).getByTestId('cell-state')).not.toHaveTextContent(/Needs you/);
		expect(within(w1).getByTestId('cell-daemon')).toHaveTextContent('mac-1');
		const w2 = screen.getByTestId('run-w2');
		// The team's avatar (initials, as on the Teams list), then the team without a version.
		expect(within(w2).getByTestId('cell-team')).toHaveTextContent(/^DE@cliq\/dev$/);
		expect(within(w2).queryByTestId('needs-you')).toBeNull();
		expect(within(w2).getByTestId('cell-daemon')).toHaveTextContent('d-abcdef');
	});

	it('sub-team runs sit under their main run (foldable); one whose main run is elsewhere links to it', async () => {
		const base = runs().items[0];
		const row = (run_id: string, run_name: string, team: string, parent: { run_id: string; run_name: string | null; phase: string | null } | null = null) => ({ ...base, run_id, run_name, team, parent });
		route_fetch(() => ({ body: { ok: true, data: runs({ items: [
			row('sub-1', 'solar-lilac-fox', '@measureone/design-lld', { run_id: 'main-1', run_name: 'easy-carmine-spruce', phase: 'design' }),
			row('main-1', 'easy-carmine-spruce', '@measureone/architect'),
			row('sub-2', 'misty-oak', '@measureone/design-lld', { run_id: 'main-9', run_name: 'quiet-amber-heron', phase: 'design' }),
		] }) } }));
		render_page();
		await screen.findByTestId('run-main-1');
		expect(screen.getAllByTestId(/^run-/).map((r) => r.getAttribute('data-testid'))).toEqual(['run-main-1', 'run-sub-1', 'run-sub-2']);
		expect(within(screen.getByTestId('run-main-1')).getByTestId('sub-count')).toHaveTextContent('1 sub-team');
		expect(within(screen.getByTestId('run-sub-1')).getByRole('link', { name: 'design-lld' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/sub-1');
		expect(screen.getByTestId('run-sub-1')).toHaveTextContent('design ›design-lldsolar-lilac-fox');
		const away = within(screen.getByTestId('run-sub-2')).getByTestId('sub-team-of');
		expect(away).toHaveTextContent('sub-team of quiet-amber-heron › design');
		expect(within(away).getByRole('link', { name: 'quiet-amber-heron' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/main-9');
		fireEvent.click(screen.getByRole('button', { name: 'Hide sub-team runs of easy-carmine-spruce' }));
		expect(screen.queryByTestId('run-sub-1')).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Show sub-team runs of easy-carmine-spruce' }));
		expect(screen.getByTestId('run-sub-1')).toBeInTheDocument();
	});

	it('a resumed run: started (first try), resumed, and how long the last try took — not the gap before it', async () => {
		const base = runs().items[1];
		const H = 3_600_000;
		route_fetch(() => ({ body: { ok: true, data: runs({ items: [
			{ ...base, run_id: 'res-1', state: 'completed', started_at: now - 41 * H, resumed_at: now - 18 * H, completed_at: now - 18 * H + 60_000, updated_at: now - 18 * H + 60_000, error: null },
			{ ...base, run_id: 'once-1', state: 'completed', started_at: now - 3 * H, resumed_at: null, completed_at: now - 2 * H, updated_at: now - 2 * H, error: null },
		], total: 2 }) } }));
		render_page();
		const res = await screen.findByTestId('run-res-1');
		expect(within(res).getByTestId('cell-resumed')).toHaveTextContent('resumed 18h ago');
		expect(res).toHaveTextContent('41h ago');
		expect(res).toHaveTextContent('last try took 1m');
		const once = screen.getByTestId('run-once-1');
		expect(within(once).queryByTestId('cell-resumed')).toBeNull();
		expect(once).toHaveTextContent('took 1h');
		expect(once).not.toHaveTextContent('last try');
	});

	it('state chip, range, search and paging go to the BFF and the URL', async () => {
		const calls = route_fetch();
		render_page();
		await screen.findByTestId('run-run-1');
		fireEvent.click(screen.getByRole('button', { name: /Failed · 7d/ }));
		await waitFor(() => expect(calls.at(-1)).toMatchObject({ state: 'failed', offset: 0 }));
		// Failed defaults to the last 7 days, like its count.
		expect(calls.at(-1)!.since_ms).toEqual(expect.any(Number));
		expect(screen.getByTestId('where')).toHaveTextContent('state=failed');
		fireEvent.change(screen.getByLabelText('Search runs'), { target: { value: 'PROJ' } });
		await waitFor(() => expect(calls.at(-1)).toMatchObject({ q: 'PROJ', state: 'failed' }));
		fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
		await waitFor(() => expect(calls.at(-1)).toMatchObject({ offset: 25 }));
		expect(screen.getByTestId('where')).toHaveTextContent('page=1');
	});

	it('?team= from team pages becomes the search', async () => {
		const calls = route_fetch();
		render_page('/o/measureone/realms/prod-us/runs?team=cliq%2Ffeature-dev-js');
		await screen.findByTestId('run-run-1');
		expect(calls[0]).toMatchObject({ q: 'cliq/feature-dev-js' });
		expect(screen.getByLabelText('Search runs')).toHaveValue('cliq/feature-dev-js');
	});

	it('empty and 403 states', async () => {
		route_fetch(() => ({ body: { ok: true, data: runs({ items: [], total: 0 }) } }));
		const { unmount } = render_page('/o/measureone/realms/prod-us/runs?q=zzz');
		expect(await screen.findByText('No runs match these filters.')).toBeInTheDocument();
		unmount();
		vi.restoreAllMocks();
		route_fetch(() => ({ status: 403, body: { ok: false, error: { code: 'forbidden', message: 'No' } } }));
		render_page();
		expect(await screen.findByText('You don’t have access to this realm')).toBeInTheDocument();
	});

	it('duration formats', () => {
		expect(duration(0, 1)).toBe('—');
		expect(duration(1000, 1000 + 45_000)).toBe('45s');
		expect(duration(1000, 1000 + 65 * 60_000)).toBe('1h 05m');
	});

	it('default is newest started first (always sent: Core defaults to last updated); headers sort in Core across pages, back to page 1', async () => {
		const calls = route_fetch((b) => ({ body: { ok: true, data: runs({ offset: Number(b.offset) || 0, sortable: ['run_name', 'state', 'team', 'started_at', 'last_updated_at'] }) } }));
		render_page('/o/measureone/realms/prod-us/runs?page=2');
		await screen.findByTestId('run-run-1');
		expect(calls[0]).toEqual({ org_slug: 'measureone', slug: 'prod-us', limit: 25, offset: 50, sort_by: 'started_at', sort_dir: 'desc' });
		expect(await screen.findByRole('columnheader', { name: /^Started(?! by)/ })).toHaveAttribute('aria-sort', 'descending');
		expect(screen.queryByRole('button', { name: 'Phase' })).toBeNull();
		// Started is already the sort: a click flips it to oldest first.
		fireEvent.click(screen.getByRole('button', { name: 'Started' }));
		await waitFor(() => expect(calls.at(-1)).toEqual({ org_slug: 'measureone', slug: 'prod-us', limit: 25, offset: 0, sort_by: 'started_at', sort_dir: 'asc' }));
		expect(screen.getByTestId('where')).toHaveTextContent('?sort=started_at&dir=asc');
		// Another column: its own sort, sent as asked.
		fireEvent.click(screen.getByRole('button', { name: 'Run' }));
		await waitFor(() => expect(calls.at(-1)).toMatchObject({ sort_by: 'run_name', sort_dir: 'asc' }));
	});
});

