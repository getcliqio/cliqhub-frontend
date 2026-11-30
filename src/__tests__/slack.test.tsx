/** CliqHub's Slack app (PLAN-cliqhub-slack-app.md step 1): Org settings › Slack, and the /slack/callback page. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

const auth = { user: { id: 'u1', username: 'ann', display_name: 'Ann', email: 'a@x.com', role: 'user' as const, preferences: {} }, scopes: [], loading: false, logout: vi.fn(), refresh: vi.fn(async () => {}), acting_as: null, stop_act_as: vi.fn() };
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));

import { Slack_callback_page, Slack_channel_picker, Slack_dm_form, Slack_panel, slack_failure_text, type Slack_install } from '@/components/graphite/g_slack';
import { Destinations_editor, draft_to_destination } from '@/pages/notification_center_page';

const ORG = '11111111-2222-3333-4444-555555555555';
const NONE: Slack_install = { available: true, status: 'not_connected', team: null, installed_by: null, installed_at: null, failed_at: null };
const CONNECTED: Slack_install = { available: true, status: 'connected', team: { id: 'T1', name: 'Acme Slack', domain: 'acme.slack.com' }, installed_by: { id: 'u1', name: 'Ann' }, installed_at: 1_795_000_000_000, failed_at: null };

type Call = { url: string; body: Record<string, unknown> };
function route_fetch(answers: Record<string, (b: Record<string, unknown>) => unknown>) {
	const calls: Call[] = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
		const u = String(url);
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		calls.push({ url: u, body });
		const answer = answers[u];
		return new Response(JSON.stringify(answer ? answer(body) : { ok: true, data: {} }));
	});
	return calls;
}
function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }
const panel = (can_manage = true, path = '/orgs/o') => render(<MemoryRouter initialEntries={[path]}><Slack_panel org_id={ORG} can_manage={can_manage} /></MemoryRouter>);

afterEach(() => vi.restoreAllMocks());

describe('Org settings › Slack', () => {
	it('not connected: Add to Slack goes to Slack’s page (top-level), with a word on Slack admins approving apps', async () => {
		const assign = vi.fn();
		vi.stubGlobal('location', { ...window.location, assign });
		const calls = route_fetch({
			'/v1/slack/get_install': () => ({ ok: true, data: NONE }),
			'/v1/slack/start_install': () => ({ ok: true, data: { authorize_url: 'https://slack.com/oauth/v2/authorize?state=x' } }),
		});
		panel();
		fireEvent.click(await screen.findByTestId('slack-add'));
		await waitFor(() => expect(assign).toHaveBeenCalledWith('https://slack.com/oauth/v2/authorize?state=x'));
		expect(calls.find((c) => c.url === '/v1/slack/start_install')?.body).toEqual({ org_id: ORG });
		expect(screen.getByTestId('slack-approval-note')).toHaveTextContent('click Add to Slack again');
		vi.unstubAllGlobals();
	});

	it('connected: which workspace and by whom; Disconnect after confirming', async () => {
		let install = CONNECTED;
		const calls = route_fetch({
			'/v1/slack/get_install': () => ({ ok: true, data: install }),
			'/v1/slack/remove_install': () => { install = NONE; return { ok: true, data: NONE }; },
		});
		panel();
		expect(await screen.findByTestId('slack-connected')).toHaveTextContent('Connected to Acme Slack (acme.slack.com) · by Ann');
		fireEvent.click(screen.getByRole('button', { name: 'Disconnect…' }));
		expect(screen.getByText('Slack posts and messages stop at once.')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
		await waitFor(() => expect(calls.some((c) => c.url === '/v1/slack/remove_install')).toBe(true));
		expect(await screen.findByTestId('slack-add')).toBeInTheDocument();
	});

	it('failed: Slack stopped accepting CliqHub — Reconnect; members see the state, not the buttons; no Slack app here', async () => {
		route_fetch({ '/v1/slack/get_install': () => ({ ok: true, data: { ...CONNECTED, status: 'failed', failed_at: 1 } }) });
		const { unmount } = panel();
		expect(await screen.findByTestId('slack-connected')).toHaveTextContent('Slack stopped accepting CliqHub');
		expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
		unmount();
		vi.restoreAllMocks();

		route_fetch({ '/v1/slack/get_install': () => ({ ok: true, data: CONNECTED }) });
		const member = panel(false);
		expect(await screen.findByTestId('slack-connected')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Disconnect…' })).toBeNull();
		member.unmount();
		vi.restoreAllMocks();

		route_fetch({ '/v1/slack/get_install': () => ({ ok: true, data: { ...NONE, available: false } }) });
		panel();
		expect(await screen.findByTestId('slack-unavailable')).toHaveTextContent('Slack isn’t set up on this CliqHub.');
	});

	it('back from Slack: says whether it connected, and why not', async () => {
		route_fetch({ '/v1/slack/get_install': () => ({ ok: true, data: NONE }) });
		panel(true, '/orgs/o?tab=slack&slack=failed&error=declined');
		expect(await screen.findByText('Slack wasn’t connected: the install was cancelled in Slack.')).toBeInTheDocument();
		expect(slack_failure_text('invalid_code')).toBe('Slack wasn’t connected (invalid_code) — try Add to Slack again.');
	});
});

describe('/slack/callback', () => {
	const open = (search: string) => render(<MemoryRouter initialEntries={[`/slack/callback${search}`]}><Routes><Route path="/slack/callback" element={<Slack_callback_page />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>);

	it('finishes with Slack’s code for the org in the state, then goes to the org’s Slack settings', async () => {
		const calls = route_fetch({ '/v1/slack/complete_install': () => ({ ok: true, data: { status: 'connected', error: null, install: CONNECTED } }) });
		open(`?code=good&state=${ORG}.abc`);
		expect(await screen.findByTestId('where')).toHaveTextContent(`/orgs/${ORG}?tab=slack&slack=connected`);
		expect(calls.find((c) => c.url === '/v1/slack/complete_install')?.body).toEqual({ org_id: ORG, state: `${ORG}.abc`, code: 'good' });
	});

	it('declined in Slack (no code): finished without one; back with why', async () => {
		const calls = route_fetch({ '/v1/slack/complete_install': () => ({ ok: true, data: { status: 'failed', error: 'declined', install: NONE } }) });
		open(`?error=access_denied&state=${ORG}.abc`);
		expect(await screen.findByTestId('where')).toHaveTextContent(`/orgs/${ORG}?tab=slack&slack=failed&error=declined`);
		expect(calls.find((c) => c.url === '/v1/slack/complete_install')?.body).toEqual({ org_id: ORG, state: `${ORG}.abc` });
	});

	it('a state that’s gone: back with why; no state at all: says so', async () => {
		route_fetch({ '/v1/slack/complete_install': () => ({ ok: false, error: { code: 'state_gone', message: 'gone' } }) });
		const first = open(`?code=good&state=${ORG}.abc`);
		expect(await screen.findByTestId('where')).toHaveTextContent('slack=failed&error=state_gone');
		first.unmount();
		open('?code=good');
		expect(await screen.findByText(/This Slack link is incomplete/)).toBeInTheDocument();
	});
});

describe('the Slack channel picker', () => {
	it('Slack not connected: says where an org admin connects it', async () => {
		route_fetch({ '/v1/slack/get_channels': () => ({ ok: false, error: { code: 'slack_not_connected', message: 'Slack isn’t connected' } }) });
		render(<MemoryRouter><Slack_channel_picker org_id={ORG} taken={[]} on_pick={vi.fn()} /></MemoryRouter>);
		const note = await screen.findByTestId('slack-picker-not-connected');
		expect(note).toHaveTextContent('An org admin connects it in Org settings › Slack');
		expect(screen.getByRole('link', { name: 'Org settings › Slack' })).toHaveAttribute('href', `/orgs/${ORG}?tab=slack`);
	});

	it('Refresh from Slack reads Slack again; a channel already added can’t be picked twice', async () => {
		const calls = route_fetch({ '/v1/slack/get_channels': () => ({ ok: true, data: { items: [{ id: 'C1', name: 'deploys', is_private: false }], total: 1, next_cursor: null } }) });
		render(<MemoryRouter><Slack_channel_picker org_id={ORG} taken={['Slack · #deploys']} on_pick={vi.fn()} /></MemoryRouter>);
		expect(await screen.findByRole('button', { name: /deploys/ })).toBeDisabled();
		fireEvent.click(screen.getByRole('button', { name: 'Refresh from Slack' }));
		await waitFor(() => expect(calls.filter((c) => c.url === '/v1/slack/get_channels').map((c) => c.body)).toEqual([{ org_id: ORG }, { org_id: ORG, refresh: true }]));
	});
});

describe('your Slack DMs', () => {
	const ACME = { id: ORG, name: 'Acme', team: 'Acme Slack' };

	it('Add matches you by email; no match: says so and opens Pick my Slack account; picking adds that account', async () => {
		route_fetch({ '/v1/slack/get_people': () => ({ ok: true, data: { items: [{ id: 'U3MARIA', name: 'Maria', real_name: 'Maria Lopez' }, { id: 'U1ELAN', name: 'Elan', real_name: 'Elan Amir' }], total: 2, next_cursor: null } }) });
		const on_add = vi.fn(async (_org: string, user_id?: string) => (user_id ? null : 'No one in this org’s Slack has your email (k@x.com) — pick your Slack account'));
		render(<MemoryRouter><Slack_dm_form orgs={[ACME]} on_add={on_add} /></MemoryRouter>);
		expect(screen.getByTestId('slack-dm-form')).toHaveTextContent('Messages from CliqHub’s app in Acme Slack, for Acme’s events');
		fireEvent.click(screen.getByRole('button', { name: 'Add' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('pick your Slack account');
		fireEvent.change(await screen.findByLabelText('Search Slack people'), { target: { value: 'lopez' } });
		fireEvent.click(await screen.findByRole('button', { name: /Maria/ }));
		await waitFor(() => expect(on_add).toHaveBeenLastCalledWith(ORG, 'U3MARIA'));
		expect(on_add).toHaveBeenNthCalledWith(1, ORG, undefined);
	});

	it('offered on your own channel only where an org has Slack connected; it adds { slack_dm, org_id }', () => {
		const none = render(<MemoryRouter><Destinations_editor items={[]} where="you" on_add={vi.fn()} on_remove={vi.fn()} /></MemoryRouter>);
		expect(screen.queryByRole('option', { name: /Slack DMs/ })).toBeNull();
		none.unmount();
		render(<MemoryRouter><Destinations_editor items={[]} where="you" on_add={vi.fn()} on_remove={vi.fn()} slack_dm_orgs={[ACME]} /></MemoryRouter>);
		expect(screen.getByRole('option', { name: /Slack DMs/ })).toBeInTheDocument();
		expect(screen.queryByRole('option', { name: /Slack channel/ })).toBeNull();
		expect(draft_to_destination({ type: 'slack_dm', value: ORG })).toEqual({ type: 'slack_dm', org_id: ORG });
		expect(draft_to_destination({ type: 'slack_dm', value: ORG, user_id: 'U1' })).toEqual({ type: 'slack_dm', org_id: ORG, user_id: 'U1' });
	});
});
