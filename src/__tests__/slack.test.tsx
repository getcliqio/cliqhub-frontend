/** CliqHub's Slack app (PLAN-cliqhub-slack-app.md step 1): Org settings › Slack, and the /slack/callback page. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

const auth = { user: { id: 'u1', username: 'ann', display_name: 'Ann', email: 'a@x.com', role: 'user' as const, preferences: {} }, scopes: [], loading: false, logout: vi.fn(), refresh: vi.fn(async () => {}), acting_as: null, stop_act_as: vi.fn() };
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));

import { Slack_callback_page, Slack_panel, slack_failure_text, type Slack_install } from '@/components/graphite/g_slack';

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
