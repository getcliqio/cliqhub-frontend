/**
 * Graphite run detail — composition read, state-driven actions, control
 * calls (cancel modes / resume), banners, stranded errors, logs,
 * canonical realm redirect, polling cadence.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { run_detail, overview_for_realm, REALM } from './fixtures_realm';
import { gs_response } from './fixtures_overview';
import type { Run_detail_data } from '@/lib/realm_inbox';

const auth = {
	user: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah', email: 's@x.com', role: 'user' as const, preferences: {} },
	loading: false,
	logout: vi.fn(),
	acting_as: null,
	stop_act_as: vi.fn(),
};
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));
vi.mock('@/components/run_in_realm_dialog', () => ({
	Run_in_realm_dialog: (p: { scope: string; slug: string; fixed_realm: { id: string }; prefill_from: { inputs: unknown; run_name: string | null; source_run_id: string } }) => (
		<div role="dialog" aria-label="Run again">
			{p.scope}/{p.slug} in {p.fixed_realm.id} · {JSON.stringify(p.prefill_from)}
		</div>
	),
}));

import { Component as RunPage, LIVE_POLL_MS, IDLE_POLL_MS, run_timing } from '@/pages/realm/run_detail_page';

function Where() {
	const loc = useLocation();
	return <div data-testid="where">{loc.pathname}{loc.search}</div>;
}

type Handler = (body: Record<string, unknown>) => { status?: number; body: unknown };

function route_fetch(detail: Run_detail_data | (() => Run_detail_data), handlers: Record<string, Handler> = {}) {
	return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
		const u = String(url);
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		if (u === '/v1/overview/get') return new Response(JSON.stringify({ ok: true, data: overview_for_realm() }));
		if (u === '/v1/getting_started/get') return gs_response(u)!;
		if (u === '/v1/run_detail/get') {
			const d = typeof detail === 'function' ? detail() : detail;
			return new Response(JSON.stringify({ ok: true, data: d }));
		}
		if (handlers[u]) {
			const r = handlers[u](body);
			return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
		}
		throw new Error(`unexpected ${u}`);
	});
}

function calls(spy: ReturnType<typeof route_fetch>, path: string) {
	return spy.mock.calls.filter(([u]) => u === path).map(([, i]) => JSON.parse(String((i as RequestInit).body)));
}

function render_page(path = '/o/measureone/realms/prod-us/runs/run-77') {
	return render(
		<MemoryRouter initialEntries={[path]}>
			<Routes>
				<Route path="/o/:org/realms/:slug/runs/:run_id" element={<><RunPage /><Where /></>} />
				<Route path="*" element={<Where />} />
			</Routes>
		</MemoryRouter>,
	);
}

/** The run's title: a small one under the realm header (the realm's name is the page's big title). */
async function ready() {
	return screen.findByTestId('run-title');
}
/** A phase's row, by name. */
function phase_row(phase: string) {
	return screen.getAllByTestId('phase-row').find((r) => r.getAttribute('data-phase-row') === phase)!;
}
/** Open a phase in place (PLAN-run-page S2; a failed / waiting / running one is open already): its story under its line. */
function open_output(phase: string) {
	const row = phase_row(phase);
	const btn = within(row).getAllByRole('button').find((b) => b.getAttribute('aria-expanded') !== null)!;
	if (btn.getAttribute('aria-expanded') !== 'true') fireEvent.click(btn);
	return within(phase_row(phase)).getByTestId('phase-open');
}
const show_details = () => fireEvent.click(screen.getByRole('tab', { name: 'Details' }));

describe('Graphite run detail', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('loads through one composition call with the run id and no Core fan-out', async () => {
		const spy = route_fetch(run_detail());
		render_page();
		expect(await ready()).toHaveTextContent('Nightly reconcile');
		expect(calls(spy, '/v1/run_detail/get')).toEqual([{ run_id: 'run-77' }]);
		const other = spy.mock.calls.map(([u]) => String(u)).filter((u) => !['/v1/run_detail/get', '/v1/run_telemetry/get', '/v1/overview/get', '/v1/getting_started/get', '/v1/realm_inbox/get' /* realm header */, '/v1/hugs/get' /* the shell's HUGs badge */].includes(u));
		expect(other).toEqual([]);
	});

	it("a phase that asked people more than once lists its rounds, each linked to its Hug (e2e: a log of the iterations)", async () => {
		const hug_rounds = [
			{ id: 'h-0', title: 'Review: match', phase: 'match', round: 1, status: 'closed', outcome: 'Rejected by Elan', created_at: 1, closed_at: 2 },
			{ id: 'h-1', title: 'Review: match', phase: 'match', round: 2, status: 'open', outcome: null, created_at: 3, closed_at: null, not_asked: [{ name: 'lee', via: 'reviewers' }] },
			{ id: 'h-9', title: 'Ask', phase: 'fetch', round: 1, status: 'closed', outcome: 'Answered by Ann', created_at: 1, closed_at: 2 },
		];
		route_fetch({ ...run_detail(), hug_rounds } as never);
		render_page();
		await ready();
		// match failed, so it is open; its rounds are its own story. fetch (asked once) is closed.
		const lines = screen.getAllByTestId('phase-rounds');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toHaveTextContent('Round 1 · Rejected by Elan');
		expect(lines[0]).toHaveTextContent('Round 2 · waiting');
		expect(within(lines[0]!).getByRole('link', { name: 'round 1' })).toHaveAttribute('href', '/hugs/h-0');
		// Its channels led to someone outside the realm: a warning (PLAN-gethugs-partner-notifications.md).
		expect(screen.getByTestId('hug-not-asked')).toHaveTextContent('Not asked: lee — not in this realm (via reviewers)');
		// The row says how many times it asked.
		expect(phase_row('match')).toHaveTextContent('2 rounds');
	});

	it('phases in order, each saying what it does; only the failed one opens by itself (PLAN-run-page S1–S2)', async () => {
		route_fetch(run_detail({
			phase_defs: [
				{ name: 'fetch', type: 'standard', agent: 'fetcher', description: 'Downloads the month’s ledger', depends_on: [], route_targets: [], max_iterations: null, commands: [], hug: null, team: null },
				{ name: 'match', type: 'gate', agent: 'matcher', description: null, depends_on: ['fetch'], route_targets: ['fetch'], max_iterations: 3, commands: [], hug: null, team: null },
			],
		}));
		render_page();
		await ready();
		expect(screen.getAllByTestId('phase-row').map((r) => r.getAttribute('data-phase-row'))).toEqual(['fetch', 'match']);
		expect(within(phase_row('fetch')).getByTestId('phase-purpose')).toHaveTextContent('Downloads the month’s ledger');
		// No description: a sentence from the team's own structure, marked as worked out.
		const derived = within(phase_row('match')).getByTestId('phase-purpose');
		expect(derived).toHaveTextContent('Gate. Checks fetch; sends it back to fetch with the problems, up to 3 times');
		expect(derived).toHaveAttribute('title', expect.stringContaining('Worked out'));
		expect(within(phase_row('fetch')).queryByTestId('phase-open')).toBeNull();
		const fail = within(phase_row('match')).getByTestId('fail-box');
		expect(fail).toHaveTextContent('ledger timeout');
		// The graph is its own view now, not on top of the list.
		expect(screen.queryByTestId('run-workflow')).toBeNull();
		expect(screen.getByRole('tab', { name: 'Run' })).toHaveAttribute('aria-selected', 'true');
		expect(screen.queryByTestId('run-artifacts')).toBeNull();
	});

	it('a failed gate out of tries: why each try was sent back (route_backs), What happened in the side panel', async () => {
		const now = Date.now();
		const d = run_detail({
			phase_defs: [{ name: 'match', type: 'gate', agent: 'matcher', description: null, depends_on: ['fetch'], route_targets: ['fetch'], max_iterations: 3, commands: [], hug: null, team: null }],
		}, { route_backs: [
			{ at: now - 200_000, phase: 'fetch', routed_by: 'match', reason: 'gross_pay null on 3 of 5', iteration: 1, max_iterations: 3 },
			{ at: now - 100_000, phase: 'fetch', routed_by: 'match', reason: 'pay_date wrong format', iteration: 2, max_iterations: 3 },
		] } as never);
		route_fetch(d);
		render_page();
		await ready();
		expect(within(phase_row('match')).getByTestId('fail-box')).toHaveTextContent('Still failing after 3 tries');
		expect(phase_row('fetch')).toHaveTextContent('sent back 2×');
		const fetch = open_output('fetch');
		expect(within(fetch).getByTestId('phase-tries')).toHaveTextContent('Try 1 sent back by match“gross_pay null on 3 of 5”');
		fireEvent.click(within(phase_row('match')).getByRole('button', { name: 'What happened' }));
		const panel = screen.getByTestId('phase-panel');
		expect(within(panel).getByTestId('what-happened')).toHaveTextContent('1 · gross_pay null on 3 of 5');
		expect(within(panel).getByTestId('what-happened')).toHaveTextContent('Starts again at fetch');
		fireEvent.click(within(panel).getByRole('tab', { name: 'About' }));
		expect(within(panel).getByTestId('phase-about')).toHaveTextContent('Sends back tofetch · up to 3×');
		fireEvent.click(within(panel).getByRole('button', { name: 'Close panel' }));
		expect(screen.queryByTestId('phase-panel')).toBeNull();
	});
	it('a phase’s stored files link straight to the Hub download (the link never expires)', async () => {
		const spy = route_fetch(run_detail({ artifacts: [{ artifact_id: 'a 1', phase: 'fetch', name: 'report.pdf', description: 'Weekly', mime_type: 'application/pdf', size_bytes: 2048, created_at: 5 }] }));
		render_page();
		await ready();
		expect(screen.queryByTestId('artifact-row')).toBeNull(); // closed until asked for
		const row = within(open_output('fetch')).getByTestId('artifact-row');
		expect(row).toHaveTextContent('report.pdf');
		expect(row).toHaveTextContent('File · 2.0 KB · Weekly');
		expect(screen.getByRole('link', { name: 'Download report.pdf' })).toHaveAttribute('href', '/v1/artifacts/download?artifact_id=a%201');
		expect(calls(spy, '/v1/artifacts/get_by_id')).toEqual([]);
	});
	it('a phase’s artifacts: files download, documents read inline; its output record isn’t listed again', async () => {
		const long = 'L'.repeat(2000);
		const spy = route_fetch(
			run_detail({ artifacts: [
				{ artifact_id: 'rec:1', source: 'record', kind: 'output', content_preview: 'fetch done', phase: 'fetch', name: 'phase_output', description: null, mime_type: 'text/plain', size_bytes: 11, created_at: 1 },
				{ artifact_id: 'rec:2', source: 'record', kind: 'chat_transcript', content_preview: long, phase: 'fetch', name: 'transcript', description: null, mime_type: 'text/plain', size_bytes: 9000, created_at: 2 },
				{ artifact_id: 'a1', source: 'file', kind: 'file', content_preview: null, phase: 'fetch', name: 'app.zip', description: null, mime_type: 'application/zip', size_bytes: 4096, created_at: 3 },
			] }),
			{ '/v1/artifacts/get_by_id': () => ({ body: { ok: true, data: { content: 'the whole transcript' } } }) },
		);
		render_page();
		await ready();
		const panel = open_output('fetch');
		expect(within(panel).getAllByTestId('artifact-row')).toHaveLength(2);
		expect(within(panel).getByRole('link', { name: 'Download app.zip' })).toHaveAttribute('href', '/v1/artifacts/download?artifact_id=a1');
		fireEvent.click(within(panel).getByRole('button', { name: 'Read transcript' }));
		await waitFor(() => expect(within(panel).getByTestId('artifact-text')).toHaveTextContent('the whole transcript'));
		expect(calls(spy, '/v1/artifacts/get_by_id')).toEqual([{ artifact_id: 'rec:2' }]);
	});
	it('a phase’s output: opening the phase shows the formatted output (and raw) under it', async () => {
		const raw = JSON.stringify({ text: '## Exec Results\n\nFAIL fetch (exit 1)', data: { total: '1', failed: '1', results: [{ name: 'fetch', pass: 'false', exit_code: '1', duration_ms: '20' }] } });
		route_fetch(run_detail({
			phase_outputs: [{
				artifact_id: 'rec:9', phase: 'fetch', created_at: 1, raw, complete: true,
				view: {
					kind: 'commands', summary: '1 of 1 command failed', body_markdown: null, steps: [], verdict: null, sources: [], sub_run: null,
					commands: { total: 1, failed: 1, items: [{ label: 'fetch', command: 'fetch', pass: false, exit_code: 1, duration_ms: 20 }] },
				},
			}],
			artifacts: [{ artifact_id: 'rec:10', source: 'record', kind: 'handoff', content_preview: 'use the cached ledger', phase: 'fetch', name: 'handoff', description: null, mime_type: 'text/plain', size_bytes: 21, created_at: 2 }],
		}));
		render_page();
		await ready();
		expect(within(phase_row('fetch')).queryByTestId('phase-output')).toBeNull(); // closed until asked for
		const open = open_output('fetch');
		const panel = within(open).getByTestId('phase-output');
		expect(within(panel).getByTestId('output-commands')).toHaveTextContent('exit 1');
		expect(within(panel).getByTestId('output-handoffs')).toHaveTextContent('use the cached ledger');
		fireEvent.click(within(panel).getByRole('button', { name: 'Raw' }));
		expect(within(panel).getByTestId('output-raw')).toHaveTextContent('"exit_code": "1"');
		// The handoff is part of the output, not listed again as a file.
		expect(within(open).queryByTestId('run-artifacts')).toBeNull();
		fireEvent.click(within(phase_row('fetch')).getByRole('button', { name: 'Close fetch' }));
		expect(within(phase_row('fetch')).queryByTestId('phase-open')).toBeNull();
	});
	it('links a sub-team phase to its sub-run', async () => {
		route_fetch(run_detail({
			phase_outputs: [{
				artifact_id: 'rec:11', phase: 'match', created_at: 1, raw: '{}', complete: true,
				view: {
					kind: 'sub_team', summary: 'Ran acme/ingest — 1 phase', body_markdown: null, steps: [], verdict: null, sources: [], commands: null,
					sub_run: { run_id: 'run-sub', team_ref: 'acme/ingest', phases: [{ phase: 'pull', ok: true, summary: '1 command passed' }] },
				},
			}],
		}));
		render_page();
		await ready();
		expect(within(open_output('match')).getByRole('link', { name: 'open the sub-run' })).toHaveAttribute('href', expect.stringContaining('/runs/run-sub'));
	});
	it('a waiting phase shows its Hug and opens it in getHugs (S4; Hugs are answered there)', async () => {
		const now = Date.now();
		const phases = [
			{ phase: 'fetch', status: 'completed', sequence: 0, started_at: now - 600_000, completed_at: now - 300_000, error: null, agent: 'fetcher' },
			{ phase: 'review', status: 'awaiting_input', sequence: 1, started_at: now - 60_000, completed_at: null, error: null, agent: 'hug' },
		];
		route_fetch(run_detail({ phases, hugs: [{ id: 'h-7', title: 'Approve the parser?', phase: 'review', created_at: now - 60_000, expires_at: null, responded: false }] }, { state: 'awaiting_input', error: null }));
		render_page();
		await ready();
		// The Hug is in its phase, not a banner on top.
		expect(screen.queryByTestId('run-hugs-banner')).toBeNull();
		const box = await within(phase_row('review')).findByTestId('hug-box');
		expect(within(box).getByText('Approve the parser?')).toBeInTheDocument();
		// Nothing is answered here: no buttons, one link to the Hug in getHugs.
		expect(within(box).queryByRole('button')).toBeNull();
		expect(within(box).getByTestId('hug-open')).toHaveAttribute('href', '/hugs/h-7');
	});

	it('says when artifacts could not be loaded', async () => {
		const d = run_detail({ partial: true });
		d.sections.artifacts = { status: 'error', error: 'storage down' };
		route_fetch(d);
		render_page();
		await ready();
		expect(screen.getByTestId('artifacts-error')).toHaveTextContent('Couldn’t load artifacts: storage down.');
	});
	it('renders phases in workflow order with errors, the run error and details', async () => {
		route_fetch(run_detail());
		render_page();
		await ready();
		const rows = screen.getAllByTestId('phase-row');
		expect(rows.map((r) => r.querySelector('.g-mono')?.textContent)).toEqual(['fetch', 'match']);
		expect(within(rows[1]).getByText('ledger timeout')).toBeInTheDocument();
		expect(screen.getByTestId('run-error')).toHaveTextContent('Timeout talking to ledger');
		show_details();
		expect(screen.getByRole('link', { name: 'ledger' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/workspaces/ws-1');
		expect(screen.getByRole('link', { name: 'd-1' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/daemons/d-1');
		expect(screen.getByText('month')).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /Timeline & DAG/ })).toBeNull();
	});

	it.each([
		['running', ['Cancel']],
		// Waiting on a person: the Hug banner links to it; there is no input form here.
		['awaiting_input', ['Cancel', 'Resume from…']],
		['failed', ['Resume from…', 'Run again']],
		['crashed', ['Resume from…', 'Run again']],
		['completed', ['Run again']],
		['cancelled', []],
	])('state %s shows actions %j', async (state, expected) => {
		route_fetch(run_detail({}, { state, error: null }));
		render_page();
		await ready();
		const group = screen.getByRole('group', { name: 'Run actions' });
		const labels = Array.from(group.querySelectorAll('button')).map((b) => b.textContent);
		expect(labels).toEqual(expected);
	});

	it('hides Run again when team_id is not scope/slug', async () => {
		route_fetch(run_detail({}, { state: 'completed', team_id: 'broken' }));
		render_page();
		await ready();
		expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
	});

	it.each([
		['hub_terminated', /marked cancelled on the Hub/],
		['already_terminal', /already finished/],
		['queued', /Cancel queued/],
	])('cancel mode %s → matching notice', async (mode, text) => {
		const spy = route_fetch(run_detail({}, { state: 'running', error: null }), { '/v1/runs/cancel': () => ({ body: { ok: true, data: { mode } } }) });
		render_page();
		await ready();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		fireEvent.click(screen.getByRole('button', { name: 'Confirm cancel' }));
		expect(await screen.findByText(text)).toBeInTheDocument();
		expect(calls(spy, '/v1/runs/cancel')).toEqual([{ run_id: 'run-77' }]);
	});

	it('why it failed: follows the failure into the sub-team review, with who answered what, and a two-step resume', async () => {
		route_fetch(run_detail({ failure: {
			reason: 'review_timed_out', summary: "Review timed out after 30m — krupali's reject didn't decide it",
			detail: "Gate 'hug-lld' escalated: Review abc timed out after 30m", hint: null, resume_from: 'draft-lld',
			chain: [
				{ run_id: 'run-77', run_name: 'Nightly reconcile', team: '@measureone/architect', phase: 'design' },
				{ run_id: 'run-lld', run_name: 'solar-lilac-fox', team: '@measureone/design-lld', phase: 'hug-lld' },
			],
			review: { hug_id: 'rv-1', status: 'expired', policy: 'any', route_targets: ['draft-lld'], reviewers: [
				{ name: 'krupali', action: 'REJECT', responded_at: new Date().toISOString(), comment: 'jobs too big' },
				{ name: 'sapan', action: null, responded_at: null, comment: null },
			] },
		} }));
		render_page();
		await ready();
		const card = screen.getByTestId('run-failure');
		expect(screen.queryByTestId('run-error')).toBeNull();
		expect(within(card).getByTestId('failure-reason')).toHaveTextContent('Review timed out');
		expect(within(card).getByTestId('failure-where')).toHaveTextContent('design›sub-team design-lldsolar-lilac-fox›hug-lld');
		expect(within(card).getAllByTestId('failure-reviewer').map((r) => r.textContent)).toEqual([
			expect.stringMatching(/^krupali“jobs too big”Rejected/), expect.stringMatching(/^sapanNo response—$/),
		]);
		expect(within(card).getByTestId('failure-resume')).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-lld?resume=draft-lld');
		expect(within(card).getByTestId('failure-two-step')).toHaveTextContent('resume this run from design');
		expect(within(card).getByRole('link', { name: 'Open review' })).toHaveAttribute('href', '/hugs/rv-1');
	});

	it('why it failed in this run: the header’s Resume opens at that phase (the card has no second Resume or Logs); ?resume= does the same', async () => {
		route_fetch(run_detail({ failure: {
			reason: 'permission', summary: 'Jira refused access', detail: 'jira: 401 Unauthorized', hint: 'Check the Jira connection or token this team uses has access, then resume.',
			chain: [{ run_id: 'run-77', run_name: 'Nightly reconcile', team: '@measureone/recon', phase: 'fetch' }], resume_from: 'fetch', review: null,
		} }));
		const { unmount } = render_page();
		await ready();
		expect(screen.getByTestId('failure-hint')).toHaveTextContent('Check the Jira connection');
		expect(screen.queryByTestId('failure-resume')).toBeNull();
		expect(within(screen.getByTestId('run-failure')).queryByRole('button', { name: 'Logs' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Resume from…' }));
		expect(screen.getByTestId('resume-select')).toHaveValue('fetch');
		unmount();
		render_page('/o/measureone/realms/prod-us/runs/run-77?resume=fetch');
		await ready();
		expect(await screen.findByTestId('resume-select')).toHaveValue('fetch');
		await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('resume='));
	});
	it('the header has no sub-team chips (the phases show them); a sub-team run leads with its team and a crumb back', async () => {
		const child = { run_id: 'run-lld', run_name: 'solar-lilac-fox', team_label: '@measureone/design-lld', parent_phase: 'design', state: 'completed', started_at: Date.now(), completed_at: Date.now(), realm_slug: null, org_slug: null };
		route_fetch(run_detail({ children: [child] }, { state: 'completed', error: null }));
		const { unmount } = render_page();
		await ready();
		expect(screen.queryByTestId('sub-team-chips')).toBeNull();
		unmount();
		vi.restoreAllMocks();
		route_fetch(run_detail({ parent: { run_id: 'run-main', run_name: 'easy-carmine-spruce', phase: 'design', state: 'failed', realm_slug: null, org_slug: null } },
			{ run_id: 'run-77', run_name: 'solar-lilac-fox', team_label: '@measureone/design-lld' }));
		const { unmount: unmount2 } = render_page();
		// One big title (the realm's); the run's small title leads with the sub-team.
		expect(await ready()).toHaveTextContent(/^design-lld$/);
		expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
		const crumb = screen.getByTestId('parent-crumb');
		expect(crumb).toHaveTextContent('easy-carmine-spruce›design›this sub-team run');
		unmount2();
		vi.restoreAllMocks();
		route_fetch(run_detail({
			parent: { run_id: 'run-lld', run_name: 'brave-rust-anchor', phase: 'assemble', state: 'failed', realm_slug: null, org_slug: null },
			ancestors: [
				{ run_id: 'run-main', run_name: 'peaceful-rust-cliff', phase: 'design', state: 'failed', realm_slug: null, org_slug: null },
				{ run_id: 'run-lld', run_name: 'brave-rust-anchor', phase: 'assemble', state: 'failed', realm_slug: null, org_slug: null },
			],
		}, { run_id: 'run-77', run_name: 'small-lint', team_label: '@measureone/lint-lld' }));
		render_page();
		expect(await ready()).toHaveTextContent(/^lint-lld$/);
		expect(screen.getByTestId('parent-crumb')).toHaveTextContent('peaceful-rust-cliff›design›brave-rust-anchor›assemble›this sub-team run');
		expect(within(crumb).getByRole('link', { name: 'easy-carmine-spruce' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-main');
	});

	it('resume defaults to the failed phase and posts from_phase', async () => {
		const spy = route_fetch(run_detail(), { '/v1/runs/resume': () => ({ body: { ok: true } }) });
		render_page();
		await ready();
		fireEvent.click(screen.getByRole('button', { name: 'Resume from…' }));
		expect(screen.getByTestId('resume-select')).toHaveValue('match');
		fireEvent.change(screen.getByTestId('resume-select'), { target: { value: 'fetch' } });
		fireEvent.click(screen.getByRole('button', { name: 'Resume from fetch' }));
		expect(await screen.findByText(/Resume queued from 'fetch'/)).toBeInTheDocument();
		// With a tx_id: Core refuses a resume without one (live run 2026-11-10: "tx_id is required").
		expect(calls(spy, '/v1/runs/resume')).toEqual([{ run_id: 'run-77', from_phase: 'fetch', tx_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
	});

	it('stranded control error offers Run again, prefilled from this run', async () => {
		route_fetch(run_detail({}, { state: 'running', error: null }), {
			'/v1/runs/cancel': () => ({ status: 409, body: { ok: false, code: 'run/daemon_stranded', error: { code: 'run/daemon_stranded', message: 'Daemon gone for 2 days' } } }),
		});
		render_page();
		await ready();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		fireEvent.click(screen.getByRole('button', { name: 'Confirm cancel' }));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Daemon gone for 2 days');
		fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
		const dlg = screen.getByRole('dialog', { name: 'Run again' });
		expect(dlg).toHaveTextContent(`measureone/recon in ${REALM.id}`);
		expect(dlg).toHaveTextContent('"source_run_id":"run-77"');
		expect(dlg).toHaveTextContent('"run_name":"Nightly reconcile (rerun)"');
	});

	it('a plain control error has no Run again shortcut and can be dismissed', async () => {
		route_fetch(run_detail({}, { state: 'running', error: null }), {
			'/v1/runs/cancel': () => ({ status: 403, body: { ok: false, error: { code: 'forbidden', message: 'Viewers cannot cancel' } } }),
		});
		render_page();
		await ready();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		fireEvent.click(screen.getByRole('button', { name: 'Confirm cancel' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Viewers cannot cancel');
		expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
		expect(screen.queryByText('Viewers cannot cancel')).toBeNull();
	});

	it('pending control disables the matching action and shows the outbox banner', async () => {
		route_fetch(run_detail({}, {
			state: 'running', error: null,
			pending_control: { tx_id: 't', endpoint: '/v1/cancel', enqueued_at: Date.now() - 60_000, attempts: 3, max_attempts: 8, delivered_at: null, last_error: 'ECONNREFUSED', ack_status: null },
		}));
		render_page();
		await ready();
		expect(screen.getByRole('button', { name: 'Cancel pending…' })).toBeDisabled();
		const banner = screen.getByTestId('pending-control-banner');
		expect(banner).toHaveTextContent('Cancel pending on daemon d-1');
		expect(banner).toHaveTextContent('3/8 delivery attempts');
		expect(banner).toHaveTextContent('ECONNREFUSED');
		expect(banner).toHaveTextContent(/isn’t answering/);
	});

	it('lost state: orphan banner wins, Resume hidden, Run again offered', async () => {
		route_fetch(run_detail({}, {
			state: 'failed', state_lost_at: Date.now(),
			pending_control: { tx_id: 't', endpoint: '/v1/resume', enqueued_at: 1, attempts: 0, max_attempts: 8, delivered_at: null, last_error: null, ack_status: null },
		}));
		render_page();
		await ready();
		expect(screen.getByTestId('orphaned-run-banner')).toBeInTheDocument();
		expect(screen.queryByTestId('pending-control-banner')).toBeNull();
		expect(screen.queryByRole('button', { name: /Resume/ })).toBeNull();
		expect(screen.getAllByRole('button', { name: 'Run again' }).length).toBeGreaterThan(0);
	});

	it('hub force-terminate banner shows attribution and reason', async () => {
		route_fetch(run_detail({}, {
			state: 'cancelled', error: null,
			force_terminate: { already_terminated: true, terminated_at: Date.now() - 120_000, terminated_by_user_id: 'u-9', terminated_reason: 'daemon offline', eligible: false, trigger: 'daemon_offline', blocker: null },
		}));
		render_page();
		await ready();
		const b = screen.getByTestId('force-terminated-banner');
		expect(b).toHaveTextContent('Cancelled on the Hub by user u-9');
		expect(b).toHaveTextContent('Reason: daemon offline');
	});

	it('an open Hug on this run links to it', async () => {
		route_fetch(run_detail({ hugs: [{ id: 'hug-9', title: 'Approve match results', phase: 'gate', created_at: Date.now() - 60_000, expires_at: Date.now() + 60_000, responded: false }] }, { state: 'awaiting_input', error: null }));
		render_page();
		await ready();
		expect(screen.getByTestId('run-hugs-banner')).toHaveTextContent('Waiting on a person: Approve match results');
		expect(screen.getByRole('link', { name: 'Answer' })).toHaveAttribute('href', '/hugs/hug-9');
	});

	it('partial composition names the missing sections', async () => {
		const d = run_detail({ partial: true });
		d.sections.labels = { status: 'error', error: 'x' };
		route_fetch(d);
		render_page();
		await ready();
		expect(screen.getByText(/Some details couldn’t be loaded \(labels\)/)).toBeInTheDocument();
	});

	it('?tab=logs deep-links to logs, which read get_logs for this run and realm', async () => {
		const spy = route_fetch(run_detail(), {
			'/v1/runs/get_logs': () => ({ body: { ok: true, lines: [{ id: 'l1', created_at: Date.now(), level: 'error', message: 'ledger timeout after 30s' }], total: 1 } }),
		});
		render_page('/o/measureone/realms/prod-us/runs/run-77?tab=logs');
		await ready();
		expect(screen.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
		expect(await screen.findByText('ledger timeout after 30s')).toBeInTheDocument();
		expect(calls(spy, '/v1/runs/get_logs')[0]).toMatchObject({ realm_id: REALM.id, run_ids: ['run-77'], offset: 0 });
		fireEvent.click(screen.getByRole('button', { name: 'error' }));
		await waitFor(() => expect(calls(spy, '/v1/runs/get_logs').at(-1)).toMatchObject({ levels: ['error'] }));
		fireEvent.click(screen.getByRole('tab', { name: 'Run' }));
		expect(screen.getByTestId('where')).not.toHaveTextContent('tab=logs');
	});

	it('logs include the sub-teams\' runs, tagged, and can be narrowed to one run', async () => {
		const child = { run_id: 'run-lld', run_name: 'lld-1', team_label: '@measureone/design-lld', parent_phase: 'design', state: 'failed', started_at: Date.now() - 60_000, completed_at: Date.now(), realm_slug: null, org_slug: null };
		const spy = route_fetch(run_detail({ children: [child] }), {
			'/v1/runs/get_logs': () => ({ body: { ok: true, total: 2, lines: [
				{ id: 'l2', run_id: 'run-lld', created_at: Date.now(), level: 'info', message: 'draft-lld started' },
				{ id: 'l1', run_id: 'run-77', created_at: Date.now() - 1000, level: 'info', message: 'design started' },
			] } }),
		});
		render_page('/o/measureone/realms/prod-us/runs/run-77?tab=logs');
		await ready();
		expect(await screen.findByText('draft-lld started')).toBeInTheDocument();
		expect(calls(spy, '/v1/runs/get_logs')[0]).toMatchObject({ run_ids: ['run-77', 'run-lld'] });
		expect(screen.getAllByTestId('log-source').map((t) => t.textContent)).toEqual(['⤷ design-lld']);
		fireEvent.click(screen.getByRole('button', { name: '⤷ design-lld' }));
		await waitFor(() => expect(calls(spy, '/v1/runs/get_logs').at(-1)).toMatchObject({ run_ids: ['run-lld'] }));
		fireEvent.click(screen.getByRole('button', { name: 'This run' }));
		await waitFor(() => expect(calls(spy, '/v1/runs/get_logs').at(-1)).toMatchObject({ run_ids: ['run-77'] }));
	});

	it('redirects to the run’s real realm when opened under another realm URL', async () => {
		route_fetch(run_detail({ realm: { id: 'r-x', slug: 'sandbox', name: 'Sandbox', org_slug: 'acme-labs' } }));
		render_page('/o/measureone/realms/prod-us/runs/run-77');
		await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/o/acme-labs/realms/sandbox/runs/run-77'));
	});

	it('404 → not-found state', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
			if (String(url) === '/v1/overview/get') return new Response(JSON.stringify({ ok: true, data: overview_for_realm() }));
			if (String(url) === '/v1/getting_started/get') return gs_response(url)!;
			return new Response(JSON.stringify({ ok: false, error: { code: 'not_found', message: 'Run not found' } }), { status: 404 });
		});
		render_page();
		expect(await screen.findByText('This run doesn’t exist')).toBeInTheDocument();
	});

	it('polls every 4s while live and 20s once finished', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let state = 'running';
		const spy = route_fetch(() => run_detail({}, { state, error: null }));
		render_page();
		await ready();
		const n0 = calls(spy, '/v1/run_detail/get').length;
		await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 10); });
		expect(calls(spy, '/v1/run_detail/get').length).toBe(n0 + 1);
		state = 'completed';
		await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 10); });
		const n1 = calls(spy, '/v1/run_detail/get').length;
		await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS * 2); });
		expect(calls(spy, '/v1/run_detail/get').length).toBe(n1);
		await act(async () => { await vi.advanceTimersByTimeAsync(IDLE_POLL_MS); });
		expect(calls(spy, '/v1/run_detail/get').length).toBe(n1 + 1);
	});
});

describe('Graphite run detail — run history', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	const H = 3_600_000;
	const design_phases = () => {
		const now = Date.now();
		return [
			{ phase: 'plan', status: 'completed', sequence: 0, started_at: now - 21 * H, completed_at: now - 20.5 * H, error: null, agent: 'planner', attempts: 1, previous_attempts: [] },
			{ phase: 'design', status: 'failed', sequence: 1, started_at: now - 20.5 * H, completed_at: now - 20 * H, error: 'sub-team run @measureone/design-lld failed', agent: null, attempts: 1, previous_attempts: [] },
		];
	};

	it('shows nothing extra for a run with one attempt', async () => {
		route_fetch(run_detail({ attempts: [{ n: 1, started_at: Date.now() - 600_000, from_phase: null, ended_at: Date.now() - 60_000, state: 'failed', failed_phase: 'match', error: null }], attempts_source: 'events', parent: null, children: [] }));
		render_page();
		await ready();
		expect(screen.queryByTestId('attempts-strip')).toBeNull();
		expect(screen.queryByTestId('parent-run')).toBeNull();
		expect(screen.queryByRole('region', { name: 'Sub-team runs' })).toBeNull();
	});

	it('shows the attempts strip for a resumed run: failed at a phase → resumed from it → completed', async () => {
		const now = Date.now();
		route_fetch(run_detail({
			attempts: [
				{ n: 1, started_at: now - 21 * H, from_phase: null, ended_at: now - 20 * H, state: 'failed', failed_phase: 'design', error: 'sub-team failed' },
				{ n: 2, started_at: now - 19 * H, from_phase: 'design', ended_at: now - 18 * H, state: 'completed', failed_phase: null, error: null, resumed_by: { username: 'sapan', display_name: 'Sapan Shah' } },
			],
			attempts_source: 'events',
		}, { state: 'completed', error: null }));
		render_page();
		await ready();
		const strip = screen.getByTestId('attempts-strip');
		expect(strip).toHaveTextContent('2 attempts');
		const items = within(strip).getAllByTestId('attempt');
		expect(items[0]).toHaveTextContent('Attempt 1 · failed at design · 20h ago');
		expect(items[1]).toHaveTextContent('Attempt 2 · completed');
		expect(within(strip).getByTestId('attempt-resume')).toHaveTextContent('Resumed from design by Sapan Shah · 19h ago');
		expect(strip).not.toHaveTextContent('from phase history');
	});

	it('a run that ran but whose daemon record is gone says so (not "no daemon assigned")', async () => {
		route_fetch(run_detail({}, { daemon_id: null, started_at: Date.now() - H }));
		render_page();
		await ready();
		show_details();
		expect(screen.getByText('daemon no longer registered')).toBeInTheDocument();
		expect(screen.queryByText('no daemon assigned')).toBeNull();
	});

	it('says when the attempts were worked out from phase history', async () => {
		route_fetch(run_detail({
			attempts: [
				{ n: 1, started_at: 1, from_phase: null, ended_at: 2, state: 'failed', failed_phase: 'match', error: null },
				{ n: 2, started_at: 3, from_phase: 'match', ended_at: null, state: 'running', failed_phase: null, error: null },
			],
			attempts_source: 'phases',
		}, { state: 'running', completed_at: null, error: null }));
		render_page();
		await ready();
		expect(screen.getByTestId('attempts-strip')).toHaveTextContent('from phase history');
		expect(within(screen.getByTestId('attempts-strip')).getAllByTestId('attempt')[1]).toHaveTextContent('Attempt 2 · running');
	});

	it('a sub-team run links back to the run and phase that spawned it', async () => {
		route_fetch(run_detail({ parent: { run_id: 'run-kf', run_name: 'kind-fern', phase: 'design', state: 'failed', realm_slug: 'prod-us', org_slug: 'measureone' } }));
		render_page();
		await ready();
		show_details();
		const parent = screen.getByTestId('parent-run');
		expect(parent).toHaveTextContent('kind-fern›design');
		expect(within(parent).getByRole('link', { name: 'kind-fern' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-kf');
	});

	it('shows the sub-team runs (failed ones too) on the phase that started them, linked', async () => {
		const now = Date.now();
		route_fetch(run_detail({
			phases: design_phases(),
			children: [{ run_id: 'run-lld', run_name: 'lld-1', team_label: '@measureone/design-lld', parent_phase: 'design', state: 'failed', started_at: now - 20.4 * H, completed_at: now - 20 * H, realm_slug: null, org_slug: null }],
		}));
		render_page();
		await ready();
		expect(screen.queryByRole('region', { name: 'Sub-team runs' })).toBeNull();
		const on_phase = screen.getByTestId('phase-child-run');
		expect(within(on_phase).getByRole('link', { name: 'lld-1' })).toHaveAttribute('href', '/o/measureone/realms/prod-us/runs/run-lld');
		expect(screen.queryByTestId('child-succeeded-later')).toBeNull();
	});
	it('flags a failed team phase whose sub-team run succeeded later, and offers resume from that phase', async () => {
		const now = Date.now();
		route_fetch(run_detail({
			phases: design_phases(),
			children: [{ run_id: 'run-lld', run_name: 'lld-1', team_label: '@measureone/design-lld', parent_phase: 'design', state: 'completed', started_at: now - 20.4 * H, completed_at: now - 2 * H, realm_slug: 'prod-us', org_slug: 'measureone' }],
		}));
		render_page();
		await ready();
		const note = screen.getByTestId('child-succeeded-later');
		expect(note).toHaveTextContent('Sub-team run lld-1 succeeded later, but this run is still failed.');
		fireEvent.click(within(note).getByRole('button', { name: 'Resume from design' }));
		expect(screen.getByTestId('resume-select')).toHaveValue('design');
	});

	it('shows earlier attempts of a phase: "sent back N×" on its line, each try in its story', async () => {
		const now = Date.now();
		const phases = design_phases();
		phases[1] = { ...phases[1]!, attempts: 2, previous_attempts: [{ attempt: 0, status: 'failed', started_at: now - 30 * H, completed_at: now - 29 * H, error: 'first try' } as never] };
		route_fetch(run_detail({ phases }));
		render_page();
		await ready();
		expect(within(phase_row('design')).getByTestId('phase-sent-back')).toHaveTextContent('sent back 1×');
		expect(within(open_output('design')).getByTestId('phase-tries')).toHaveTextContent('earlier try · failed · 29h ago');
	});
});


describe('run_timing (resumed runs keep their first start in Core)', () => {
	const H = 3_600_000;
	const now = 100 * H;
	const at = (n: number, start: number | null, end: number | null, state: 'completed' | 'failed' | 'running' = 'failed') => ({ n, started_at: start, from_phase: null, ended_at: end, state, failed_phase: null, error: null });

	it('one attempt: started → completed, no resume', () => {
		expect(run_timing({ started_at: 90 * H, completed_at: 92 * H }, [at(1, 90 * H, 92 * H, 'completed')], false, now)).toEqual({ resumed_at: null, active_ms: 2 * H });
		expect(run_timing({ started_at: 99 * H, completed_at: null }, null, true, now)).toEqual({ resumed_at: null, active_ms: H });
	});

	it('resumed: the latest attempt is "resumed", the time sums the attempts (the gap left out)', () => {
		// First try ran 59h→55h ago and failed; resumed 18h ago, done a minute later.
		const run = { started_at: 41 * H, completed_at: 82 * H + 60_000 };
		expect(run_timing(run, [at(1, 41 * H, 45 * H), at(2, 82 * H, 82 * H + 60_000, 'completed')], false, now)).toEqual({ resumed_at: 82 * H, active_ms: 4 * H + 60_000 });
	});

	it('resumed and running: the last attempt runs until now', () => {
		const run = { started_at: 10 * H, completed_at: null };
		expect(run_timing(run, [at(1, 10 * H, 12 * H), at(2, 99 * H, null, 'running')], true, now)).toEqual({ resumed_at: 99 * H, active_ms: 3 * H });
	});

	it('an attempt without times: falls back to started → completed', () => {
		const run = { started_at: 10 * H, completed_at: 20 * H };
		expect(run_timing(run, [at(1, null, 12 * H), at(2, 15 * H, 20 * H, 'completed')], false, now)).toEqual({ resumed_at: 15 * H, active_ms: 10 * H });
	});
});
