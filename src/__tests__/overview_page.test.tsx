/**
 * Overview page + Graphite shell. You work in one org at a time: the org
 * comes from ?org=, the last org used in this browser (tests start in
 * measureone, see setup.ts), the default realm's org, or your only org;
 * with several orgs and none of those, an org picker. Also: empty, partial,
 * errors, site-admin visibility, the org switcher, breadcrumb, footer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { Overview_data } from '@/lib/overview';
import type { Inbox_item } from '@/lib/inbox';
import { multi_org_overview, single_org_overview, org, realm, counts, run, gs_response, ORG_A, ORG_B } from './fixtures_overview';

const auth = {
	user: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah', email: 's@x.com', role: 'user' as 'user' | 'admin', preferences: {} },
	loading: false,
	logout: vi.fn(),
	acting_as: null as null | { actor_id: string; actor_username: string },
	stop_act_as: vi.fn(),
};

// Stable like the real hook (useCallback) so effects don't re-run each render.
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({
	useAuth: () => auth,
	useAuthFetch: () => stable_fetch,
}));

import { Component as OverviewPage } from '@/pages/overview_page';

function Where() {
	const loc = useLocation();
	return <div data-testid="where">{loc.pathname}{loc.search}</div>;
}

function respond(data: Overview_data | null, init: { status?: number; body?: unknown } = {}) {
	return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
		gs_response(url) ?? new Response(JSON.stringify(init.body ?? { ok: true, data }), { status: init.status ?? 200 }));
}

/** Calls to the overview route only (the shell also reads getting-started). */
function overview_calls(spy: { mock: { calls: unknown[][] } }) {
	return spy.mock.calls.filter(([u]) => u === '/v1/overview/get');
}

function render_page(path = '/home') {
	return render(
		<MemoryRouter initialEntries={[path]}>
			<Routes>
				<Route path="/home" element={<><OverviewPage /><Where /></>} />
				<Route path="*" element={<Where />} />
			</Routes>
		</MemoryRouter>,
	);
}

describe('Overview page', () => {
	beforeEach(() => {
		auth.user.role = 'user';
		auth.acting_as = null;
	});
	afterEach(() => vi.restoreAllMocks());

	it('makes exactly one BFF call and no direct Core fan-out', async () => {
		const spy = respond(multi_org_overview());
		render_page();
		await screen.findByTestId('stat-running');
		expect(overview_calls(spy)).toHaveLength(1);
		const [url, init] = overview_calls(spy)[0] as [string, RequestInit];
		expect(url).toBe('/v1/overview/get');
		expect(init.method).toBe('POST');
		expect(JSON.parse(String(init.body))).toEqual({});
	});

	it('opens in the remembered org: its counts and runs only (PLAN-dashboard.md)', async () => {
		respond(multi_org_overview());
		render_page();
		expect(await screen.findByTestId('stat-running')).toHaveTextContent('2');
		expect(screen.getByTestId('view-switcher')).toHaveTextContent('MeasureOne');
		expect(screen.getByTestId('stat-running')).toHaveTextContent('in 1 realm');
		const done = screen.getByTestId('stat-finished');
		expect(done).toHaveTextContent('Finished · last 24h');
		expect(done).toHaveTextContent('12');
		expect(within(done).getByTestId('count-completed')).toHaveTextContent('9 completed');
		expect(within(done).getByTestId('count-failed')).toHaveTextContent('2 failed');
		expect(within(done).getByTestId('count-cancelled')).toHaveTextContent('1 cancelled');
		const table = screen.getByTestId('runs-table');
		expect(within(table).getAllByTestId(/^run-/).map((r) => r.dataset.testid)).toEqual(['run-run-1843', 'run-run-1850', 'run-run-1801', 'run-run-1799']);
		expect(within(table).queryByTestId('run-run-7')).toBeNull();
	});

	it('nothing else: no greeting, HUGs card, Realms panel, Needs attention or Daemons', async () => {
		respond(multi_org_overview());
		render_page();
		await screen.findByTestId('stat-running');
		for (const gone of ['hugs-in-gethugs', 'needs-attention', 'stat-Daemons', 'stat-Runs waiting']) expect(screen.queryByTestId(gone)).toBeNull();
		expect(screen.queryByRole('region', { name: 'Realms' })).toBeNull();
		expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
	});

	it('each row: status, run (linking to it), team, realm, phase, started, duration; a waiting run says so', async () => {
		respond(multi_org_overview());
		render_page();
		const live = await screen.findByTestId('run-run-1843');
		expect(within(live).getByTestId('status-running')).toHaveTextContent('running');
		expect(within(live).getByRole('link', { name: 'PROJ-491 · Webhook signing' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-1843');
		expect(live).toHaveTextContent('@cliq/feature-dev-js');
		expect(live).toHaveTextContent('prod-us');
		expect(live).toHaveTextContent('build');
		expect(live).toHaveTextContent('14m ago');
		expect(live).toHaveTextContent('14m');
		expect(within(screen.getByTestId('run-run-1850')).getByTestId('status-waiting')).toHaveTextContent('⏸waiting');
		// A green dot on the left marks live runs; the status is the last column.
		expect(within(live).getByTestId('live-dot')).toBeInTheDocument();
		// Running and waiting runs both get the fading dot.
		expect(within(live).getByTestId('live-dot')).toHaveClass('motion-safe:animate-pulse');
		expect(within(screen.getByTestId('run-run-1850')).getByTestId('live-dot')).toHaveClass('motion-safe:animate-pulse');
		expect(within(screen.getByTestId('run-run-1801')).queryByTestId('live-dot')).toBeNull();
		const cells = live.querySelectorAll('td');
		expect(cells[cells.length - 1]).toContainElement(within(live).getByTestId('status-running'));
		expect(within(screen.getByTestId('runs-table')).getAllByRole('columnheader').at(-1)).toHaveTextContent('Status');
		const ok = screen.getByTestId('run-run-1801');
		expect(within(ok).getByTestId('status-completed')).toBeInTheDocument();
		expect(ok).toHaveTextContent('1h');
		const bad = screen.getByTestId('run-run-1799');
		expect(within(bad).getByTestId('status-failed')).toBeInTheDocument();
		expect(bad).toHaveTextContent('ask');
	});

	it('?org= re-scopes counts and runs without another request', async () => {
		const spy = respond(multi_org_overview());
		render_page('/home?org=acme-labs');
		expect(await screen.findByTestId('stat-running')).toHaveTextContent('0');
		expect(screen.getByTestId('stat-running')).toHaveTextContent('nothing running');
		expect(screen.getByTestId('stat-finished')).toHaveTextContent('1 completed');
		expect(within(screen.getByTestId('runs-table')).getAllByTestId(/^run-/).map((r) => r.dataset.testid)).toEqual(['run-run-7']);
		expect(overview_calls(spy)).toHaveLength(1);
		await waitFor(() => expect(window.localStorage.getItem('cliqhub.last_org')).toBe('acme-labs'));
	});

	it('sorts by a column header: first click, then reversed, then back to the server order', async () => {
		respond(multi_org_overview());
		render_page();
		const table = await screen.findByTestId('runs-table');
		const order = () => within(table).getAllByTestId(/^run-/).map((r) => r.dataset.testid!.slice(4));
		fireEvent.click(within(table).getByTestId('sort-run'));
		expect(order()).toEqual(['run-1799', 'run-1850', 'run-1801', 'run-1843']);
		expect(within(table).getByTestId('sort-run').closest('th')).toHaveAttribute('aria-sort', 'ascending');
		fireEvent.click(within(table).getByTestId('sort-run'));
		expect(order()).toEqual(['run-1843', 'run-1801', 'run-1850', 'run-1799']);
		fireEvent.click(within(table).getByTestId('sort-run'));
		expect(order()).toEqual(['run-1843', 'run-1850', 'run-1801', 'run-1799']);
		fireEvent.click(within(table).getByTestId('sort-duration'));
		expect(order()[0]).toBe('run-1801');
	});

	it('status filter and the stat clicks narrow the table, kept in the URL', async () => {
		respond(multi_org_overview());
		render_page();
		const table = await screen.findByTestId('runs-table');
		const ids = () => within(table).queryAllByTestId(/^run-/).map((r) => r.dataset.testid!.slice(4));
		fireEvent.click(within(screen.getByTestId('stat-finished')).getByTestId('count-failed'));
		expect(ids()).toEqual(['run-1799']);
		expect(screen.getByTestId('where')).toHaveTextContent('status=failed');
		fireEvent.click(within(screen.getByTestId('stat-running')).getByRole('button', { name: /Show the 2 running runs/ }));
		expect(ids()).toEqual(['run-1843', 'run-1850']);
		fireEvent.change(screen.getByTestId('filter-status'), { target: { value: 'finished' } });
		expect(ids()).toEqual(['run-1801', 'run-1799']);
		fireEvent.change(screen.getByTestId('filter-status'), { target: { value: 'cancelled' } });
		expect(screen.getByTestId('runs-empty')).toHaveTextContent('No runs match this filter.');
		fireEvent.change(screen.getByTestId('filter-status'), { target: { value: 'all' } });
		expect(ids()).toHaveLength(4);
		expect(screen.getByTestId('where')).not.toHaveTextContent('status=');
	});

	it('realm filter asks the BFF for that realm (exact counts), keeps it in the URL, and links its runs list', async () => {
		const spy = respond(multi_org_overview());
		render_page();
		const select = await screen.findByTestId('filter-realm');
		expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'prod-us', 'staging']);
		fireEvent.change(select, { target: { value: 'r-prod' } });
		await waitFor(() => expect(overview_calls(spy)).toHaveLength(2));
		expect(JSON.parse(String((overview_calls(spy)[1] as [string, RequestInit])[1].body))).toEqual({ realm_id: 'r-prod' });
		expect(screen.getByTestId('where')).toHaveTextContent('realm=r-prod');
		expect(screen.getByRole('link', { name: 'View all runs →' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs');
	});

	it('says when there are more runs than shown', async () => {
		const d = single_org_overview();
		d.orgs[0] = { ...d.orgs[0], counts: counts({ running: 60, ended_24h: 90, completed_24h: 90 }) };
		d.totals = { ...d.orgs[0].counts, orgs: 1, realms: 2 };
		d.runs = Array.from({ length: 100 }, (_, i) => run({ run_id: `r${i}` }));
		respond(d);
		render_page();
		expect(await screen.findByTestId('runs-capped')).toHaveTextContent('Showing 100 of 150');
	});

	it('empty: nothing running and nothing finished', async () => {
		const d = single_org_overview();
		d.orgs[0] = { ...d.orgs[0], counts: counts() };
		d.totals = { ...counts(), orgs: 1, realms: 2 };
		d.runs = [];
		respond(d);
		render_page();
		expect(await screen.findByTestId('runs-empty')).toHaveTextContent('Nothing running and nothing finished in the last 24 hours.');
	});

	it('shows onboarding when the user has no realms', async () => {
		respond({ orgs: [], totals: { ...counts(), orgs: 0, realms: 0 }, runs: [], runs_total: 0, partial: false });
		render_page();
		expect(await screen.findByText('You don’t have any realms yet')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Create a realm' })).toHaveAttribute('href', '/realms');
	});

	it('partial data: says the numbers cover only what loaded', async () => {
		const d = multi_org_overview();
		d.orgs[1] = { ...d.orgs[1], status: 'error', error: 'No access to org', realms: [] };
		d.partial = true;
		respond(d);
		render_page('/home?org=acme-labs');
		expect(await screen.findByText(/Numbers below cover only what loaded/)).toBeInTheDocument();
		expect(within(screen.getByTestId('sidebar-realms')).getByText('Couldn’t load Acme Labs')).toBeInTheDocument();
	});

	it('shows an error with retry when the BFF fails, and recovers', async () => {
		let n = 0;
		const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => gs_response(url) ?? (n++ === 0
			? new Response(JSON.stringify({ ok: false, error: { code: 'upstream', message: 'Core unreachable' } }), { status: 502 })
			: new Response(JSON.stringify({ ok: true, data: single_org_overview() }))));
		render_page();
		expect(await screen.findByRole('alert')).toHaveTextContent('Core unreachable');
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByTestId('stat-running')).toBeInTheDocument();
		expect(overview_calls(spy)).toHaveLength(2);
	});

	it('network failure keeps the page usable', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { const g = gs_response(url); if (g) return g; throw new Error('offline'); });
		render_page();
		expect(await screen.findByRole('alert')).toHaveTextContent('Network error');
	});

	it('Admin entry only for site admins, and it opens admin mode', async () => {
		respond(single_org_overview());
		const { unmount } = render_page('/home?x=1');
		await screen.findByRole('heading', { level: 1 });
		fireEvent.click(screen.getByTestId('account-button'));
		expect(within(screen.getByRole('menu', { name: 'Account' })).queryByRole('menuitem', { name: /Site admin/ })).toBeNull();
		unmount();
		auth.user.role = 'admin';
		respond(single_org_overview());
		render_page('/home?x=1');
		await screen.findByRole('heading', { level: 1 });
		fireEvent.click(screen.getByTestId('account-button'));
		const menu = screen.getByRole('menu', { name: 'Account' });
		expect(within(menu).getByText(/site admin/)).toBeInTheDocument();
		fireEvent.click(within(menu).getByRole('menuitem', { name: /Site admin.*SITE/ }));
		expect(await screen.findByTestId('where')).toHaveTextContent(/^\/admin$/);
	});
});

describe('Sidebar realms', () => {
	afterEach(() => vi.restoreAllMocks());

	it('realm shortcuts under Realms: the org’s realms only, no org badges, linking to the realm inbox', async () => {
		respond(multi_org_overview());
		render_page();
		await screen.findByRole('heading', { level: 1 });
		const side = screen.getByTestId('sidebar-realms');
		const links = within(side).getAllByRole('link');
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['/o/measureone/realms/prod-us/inbox', '/o/measureone/realms/staging/inbox']);
		expect(links.map((a) => a.textContent)).toEqual([expect.stringMatching(/^prod-us/), expect.stringMatching(/^staging/)]);
		// No "waiting on you" counts: getHugs has them.
		expect(within(side).queryByLabelText(/waiting on you/)).toBeNull();
		// Nav links carry the org.
		expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/home?org=measureone');
	});

	it('caps at 5 (waiting for input first, then latest activity) with an "All N realms" link', async () => {
		const many = Array.from({ length: 14 }, (_, i) => realm({ id: `r${i}`, slug: `realm-${String(i).padStart(2, '0')}`, org_id: ORG_A, org_slug: 'measureone', last_activity_at: i, awaiting_input: i === 3 ? 2 : 0 }));
		const d = single_org_overview();
		d.orgs = [org({ id: ORG_A, slug: 'measureone', display_name: 'MeasureOne', role: 'owner', counts: counts(), realms: many })];
		d.totals = { ...d.totals, realms: 14 };
		respond(d);
		render_page();
		await screen.findByRole('heading', { level: 1 });
		const side = screen.getByTestId('sidebar-realms');
		const links = within(side).getAllByRole('link');
		expect(links).toHaveLength(6);
		expect(links[0]).toHaveTextContent('realm-03');
		expect(links[1]).toHaveTextContent('realm-13');
		expect(links[5]).toHaveTextContent('All 14 realms →');
		expect(links[5]).toHaveAttribute('href', '/realms?org=measureone');
	});
});

describe('Org switcher', () => {
	afterEach(() => vi.restoreAllMocks());

	async function open(path = '/home') {
		respond(multi_org_overview());
		render_page(path);
		await screen.findByRole('heading', { level: 1 });
		fireEvent.click(screen.getByTestId('view-switcher'));
		return screen.getByRole('dialog', { name: 'Switch organization' });
	}

	it('lists organizations only (role, realm count, waiting), the current one marked', async () => {
		const dlg = await open();
		const options = within(dlg).getAllByRole('option');
		expect(options.map((o) => o.textContent)).toEqual([expect.stringMatching(/MeasureOne.*owner · 2 realms/), expect.stringMatching(/Acme Labs.*member · 1 realm/)]);
		expect(within(dlg).getByRole('option', { name: /MeasureOne/ })).toHaveAttribute('aria-current', 'true');
		expect(within(dlg).queryByText(/All my work/)).toBeNull();
		expect(within(dlg).queryByRole('option', { name: /prod-us/ })).toBeNull();
	});

	it('picking an org switches the whole app and remembers it', async () => {
		const dlg = await open();
		fireEvent.click(within(dlg).getByRole('option', { name: /Acme Labs/ }));
		expect(await screen.findByTestId('where')).toHaveTextContent('/home?org=acme-labs');
		expect(screen.getByTestId('view-switcher')).toHaveTextContent('Acme Labs');
		expect(screen.getByTestId('view-switcher')).toHaveTextContent('Organization · member');
		expect(window.localStorage.getItem('cliqhub.last_org')).toBe('acme-labs');
	});

	it('search narrows the orgs and Enter switches to the first hit', async () => {
		const dlg = await open();
		fireEvent.change(within(dlg).getByPlaceholderText('Switch organization…'), { target: { value: 'acme' } });
		expect(within(dlg).getAllByRole('option')).toHaveLength(1);
		fireEvent.keyDown(dlg, { key: 'Enter' });
		expect(await screen.findByTestId('where')).toHaveTextContent('/home?org=acme-labs');
	});

	it('arrow keys move the selection', async () => {
		const dlg = await open();
		fireEvent.keyDown(dlg, { key: 'ArrowDown' });
		expect(within(dlg).getByRole('option', { name: /Acme Labs/ })).toHaveAttribute('aria-selected', 'true');
		fireEvent.keyDown(dlg, { key: 'Enter' });
		expect(await screen.findByTestId('where')).toHaveTextContent('/home?org=acme-labs');
	});

	it('shows a no-match message', async () => {
		const dlg = await open();
		fireEvent.change(within(dlg).getByPlaceholderText('Switch organization…'), { target: { value: 'zzz' } });
		expect(within(dlg).getByText(/No organization matches/)).toBeInTheDocument();
	});

	it('closes on Escape and toggles with ⌘J', async () => {
		const dlg = await open();
		fireEvent.keyDown(dlg, { key: 'Escape' });
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Switch organization' })).toBeNull());
		fireEvent.keyDown(document, { key: 'j', metaKey: true });
		expect(screen.getByRole('dialog', { name: 'Switch organization' })).toBeInTheDocument();
		void ORG_B;
	});
});

describe('Breadcrumb, account menu', () => {
	afterEach(() => vi.restoreAllMocks());

	it('the breadcrumb starts at the org; there is no step-up to “all”', async () => {
		respond(multi_org_overview());
		render_page('/home?org=acme-labs');
		await screen.findByRole('heading', { level: 1 });
		expect(screen.queryByTestId('view-step-up')).toBeNull();
		const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
		expect(within(crumb).queryByRole('link', { name: /All my work/ })).toBeNull();
		expect(within(crumb).getByRole('link', { name: /Acme Labs/ })).toHaveAttribute('href', '/home?org=acme-labs');
		expect(within(crumb).getByText('Dashboard')).toHaveAttribute('aria-current', 'page');
	});

	it('account menu (top right): profile, tokens, Getting started progress, Docs, sign out', async () => {
		respond(single_org_overview());
		render_page();
		await screen.findByRole('heading', { level: 1 });
		expect(screen.queryByTestId('sidebar-footer')).toBeNull();
		await waitFor(() => { fireEvent.click(screen.getByTestId('account-button')); expect(screen.getByRole('menu', { name: 'Account' })).toBeInTheDocument(); });
		const menu = screen.getByRole('menu', { name: 'Account' });
		expect(await within(menu).findByLabelText('2 of 4 done')).toHaveTextContent('2 / 4');
		expect(within(menu).getByRole('menuitem', { name: /Getting started/ })).toHaveAttribute('href', '/getting-started');
		expect(within(menu).getByRole('menuitem', { name: /Docs/ })).toHaveAttribute('target', '_blank');
		expect(within(menu).getByRole('menuitem', { name: 'Security' })).toHaveAttribute('href', '/settings?tab=tokens');
		fireEvent.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
		expect(auth.logout).toHaveBeenCalled();
	});
});
