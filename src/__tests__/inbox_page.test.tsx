/**
 * Graphite Inbox — system events for the org (HUG events live in HUGs), one
 * BFF read per filter, the bell, row actions, and the shell's flat nav.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { multi_org_overview, gs_response, ORG_A } from './fixtures_overview';
import type { Inbox_item, Inbox_data } from '@/lib/inbox';
import { inbox_action, inbox_kind } from '@/lib/inbox';

const auth = {
	user: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah', email: 's@x.com', role: 'user' as const, preferences: {} },
	loading: false, logout: vi.fn(), acting_as: null, stop_act_as: vi.fn(),
};
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));

import { Component as InboxPage } from '@/pages/inbox_page';

const now = Date.now();
function item(id: string, over: Partial<Inbox_item> = {}): Inbox_item {
	return {
		id, event: 'run.failed', title: `Title ${id}`, message: 'Boom', severity: 'error', org_id: ORG_A, org_slug: 'measureone',
		realm_id: 'r-prod', realm_slug: 'prod-us', team: 'recon', run_id: 'run-1', phase: null, channel_id: null,
		original_event: null, at: now - 60_000, ...over,
	};
}

function overview_with_inbox() {
	const d = multi_org_overview();
	return { ...d, inbox: { new_count: 3, capped: false, status: 'ok' as const, latest: [item('n1'), item('n2', { event: 'notification.failed', channel_id: 'ch-1', title: 'Delivery failed: run.failed' })] } };
}

type Call = { url: string; body: Record<string, unknown> };
function route_fetch(inbox: (body: Record<string, unknown>) => Inbox_data = () => ({ items: [item('a'), item('b', { event: 'run.completed' })], next_until_ms: null, orgs: [], partial: false })) {
	const calls: Call[] = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
		const u = String(url);
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		calls.push({ url: u, body });
		if (u === '/v1/overview/get') return new Response(JSON.stringify({ ok: true, data: overview_with_inbox() }));
		if (u === '/v1/getting_started/get') return gs_response(u)!;
		if (u === '/v1/inbox/get') return new Response(JSON.stringify({ ok: true, data: inbox(body) }));
		throw new Error(`unexpected ${u}`);
	});
	return calls;
}

function render_page(path = '/inbox') {
	return render(
		<MemoryRouter initialEntries={[path]}>
			<Routes><Route path="/inbox" element={<InboxPage />} /></Routes>
		</MemoryRouter>,
	);
}

describe('Shell nav', () => {
	afterEach(() => vi.restoreAllMocks());

	it('you are at the bottom left: your menu opens there (settings, tokens, help, sign out); the top bar has only theme, bell and Marketplace', async () => {
		route_fetch();
		render_page();
		await screen.findByTestId('inbox-item-a');
		const footer = screen.getByTestId('sidebar-account');
		expect(within(screen.getByTestId('sidebar')).getByTestId('account-button')).toBe(within(footer).getByTestId('account-button'));
		expect(within(screen.getByRole('banner')).queryByTestId('account-button')).toBeNull();
		expect(within(screen.getByRole('banner')).getByTestId('theme-toggle')).toBeInTheDocument();
		fireEvent.click(within(footer).getByTestId('account-button'));
		const menu = within(footer).getByRole('menu', { name: 'Account' });
		const items = within(menu).getAllByRole('menuitem').map((m) => m.textContent ?? '');
		expect(items).toEqual(expect.arrayContaining(['Profile', 'Security', 'All settings', 'Sign out']));
		expect(items.some((t) => /My notifications/.test(t))).toBe(false);
		expect(within(menu).queryByRole('radiogroup', { name: 'Theme' })).toBeNull();
	});

	it('one flat list of resources (no Inbox — that is the bell); realm shortcuts under Realms; Org admin group for owners; Marketplace top right', async () => {
		route_fetch();
		render_page();
		await screen.findByTestId('inbox-item-a');
		const nav = screen.getByRole('navigation', { name: 'Main' });
		const main = ['Dashboard', 'HUGs', 'Realms', 'Teams'];
		for (const label of main) expect(within(nav).getByRole('link', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
		// No Events page: notifications live in Org settings and each realm's Settings.
		expect(within(nav).queryByRole('link', { name: /^Events/ })).toBeNull();
		// The inbox lives behind the bell, not in the sidebar.
		expect(within(nav).queryByRole('link', { name: /^Inbox/ })).toBeNull();
		expect(within(nav).queryByText('Work')).toBeNull();
		expect(within(nav).queryByText('Manage')).toBeNull();
		expect(within(nav).getByRole('link', { name: /^HUGs/ })).toHaveAttribute('href', '/hugs?org=measureone');
		expect(within(nav).getByRole('link', { name: /^HUGs/ })).toHaveTextContent(/^HUGs$/);
		expect(within(screen.getByTestId('sidebar-realms')).getAllByRole('link').map((a) => a.textContent)).toEqual([expect.stringMatching(/^prod-us/), expect.stringMatching(/^staging/)]);
		// measureone: you're the owner → Org admin.
		const admin = within(nav).getByTestId('nav-org-admin');
		expect(within(admin).getAllByRole('link').map((a) => a.textContent)).toEqual(['Members', 'Scopes', 'Agents', 'Notifications', 'Org settings']);
		expect(within(nav).queryByRole('link', { name: /Marketplace/ })).toBeNull();
		// No Marketplace button in the top bar for now.
		expect(screen.queryByTestId('marketplace-link')).toBeNull();
	});

	it('members (not admins) see no Org admin group', async () => {
		window.localStorage.setItem('cliqhub.last_org', 'acme-labs');
		route_fetch();
		render_page();
		await screen.findByTestId('inbox-item-a');
		expect(screen.queryByTestId('nav-org-admin')).toBeNull();
		expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: /^Teams/ })).toBeInTheDocument();
	});
});

describe('Inbox · events', () => {
	afterEach(() => vi.restoreAllMocks());

	it('one inbox call scoped to the org; filters map to event types (Hugs: a Hug’s events); row links', async () => {
		const calls = route_fetch();
		render_page('/inbox?org=measureone');
		await screen.findByTestId('inbox-item-a');
		const reads = () => calls.filter((c) => c.url === '/v1/inbox/get');
		expect(reads()).toHaveLength(1);
		expect(reads()[0].body).toEqual({ limit: 50, org_id: ORG_A });
		expect(within(screen.getByTestId('inbox-item-a')).getByRole('link', { name: 'Investigate' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-1');
		expect(screen.getByTestId('inbox-item-b')).toBeInTheDocument();

		const why = within(screen.getByTestId('inbox-item-a')).getByRole('link', { name: 'Why did I get this?' });
		expect(why.getAttribute('href')).toBe('/notifications?tab=check&org=measureone&realm=r-prod&event=run.failed');

		fireEvent.click(screen.getByRole('button', { name: 'Delivery problems' }));
		await waitFor(() => expect(reads().at(-1)!.body).toEqual({ limit: 50, org_id: ORG_A, types: ['notification.failed'] }));
		fireEvent.click(screen.getByRole('button', { name: 'Hugs' }));
		await waitFor(() => expect(reads().at(-1)!.body).toEqual({ limit: 50, org_id: ORG_A, types: ['hug.asked', 'hug.reminded', 'hug.answered', 'hug.closed', 'hug.expired', 'hug.cancelled'] }));
	});

	it('shows older pages with the cursor', async () => {
		const calls = route_fetch((body) => (body.until_ms
			? { items: [item('old', { at: now - 3 * 86_400_000 })], next_until_ms: null, orgs: [], partial: false }
			: { items: [item('a')], next_until_ms: 12345, orgs: [], partial: false }));
		render_page('/inbox');
		await screen.findByTestId('inbox-item-a');
		fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
		await screen.findByTestId('inbox-item-old');
		expect(calls.filter((c) => c.url === '/v1/inbox/get').at(-1)!.body).toMatchObject({ limit: 50, until_ms: 12345 });
		expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
	});

	it('names orgs that failed to load', async () => {
		route_fetch(() => ({ items: [item('a')], next_until_ms: null, orgs: [{ id: 'x', slug: 'acme-labs', display_name: 'Acme Labs', status: 'error', error: 'down' }], partial: true }));
		render_page('/inbox');
		expect(await screen.findByText(/Couldn’t load notifications for Acme Labs/)).toBeInTheDocument();
	});
});

describe('Bell', () => {
	afterEach(() => vi.restoreAllMocks());

	it('shows a new-dot (never a count) and the latest, with a Fix channel link for delivery problems', async () => {
		route_fetch();
		render_page();
		expect(await screen.findByTestId('bell-new')).toBeInTheDocument();
		expect(screen.getByTestId('bell')).toHaveAccessibleName('Notifications (new)');
		expect(screen.getByTestId('bell')).not.toHaveTextContent(/\d/);
		fireEvent.click(screen.getByTestId('bell'));
		const pop = screen.getByRole('dialog', { name: 'Latest notifications' });
		expect(within(pop).getByText('Title n1')).toBeInTheDocument();
		expect(within(pop).getByRole('link', { name: 'Fix channel' })).toHaveAttribute('href', '/notifications?tab=channels&channel=ch-1&org=measureone');
		expect(within(pop).getByRole('link', { name: 'Open inbox →' })).toHaveAttribute('href', '/inbox?tab=all&org=measureone');
	});
});

describe('inbox helpers', () => {
	it('kinds and actions', () => {
		expect(inbox_kind('run.crashed')).toBe('failed');
		expect(inbox_kind('notification.failed')).toBe('delivery');
		expect(inbox_kind('hug.expired')).toBe('info');
		expect(inbox_kind('daemon.offline')).toBe('daemon');
		expect(inbox_action(item('d', { event: 'daemon.offline', run_id: null }))).toEqual({ label: 'Open realm', href: '/o/measureone/realms/prod-us/inbox' });
		expect(inbox_action(item('x', { realm_slug: null, org_slug: null, run_id: null, event: 'auth.api_key_created' }))).toBeNull();
	});

	it('a Hug’s item opens the Hug in CliqHub: Answer while it waits on you, Open Hug once done or for news', () => {
		expect(inbox_action(item('h1', { event: 'hug.asked', hug_id: 'hug-9' }))).toEqual({ label: 'Answer', href: '/hugs/hug-9' });
		expect(inbox_action(item('h2', { event: 'hug.reminded', hug_id: 'hug-9', done: true }))).toEqual({ label: 'Open Hug', href: '/hugs/hug-9' });
		expect(inbox_action(item('h3', { event: 'hug.answered', hug_id: 'hug-9' }))).toEqual({ label: 'Open Hug', href: '/hugs/hug-9' });
	});
});
