/**
 * CliqHub's Slack app (PLAN-cliqhub-slack-app.md step 1): Org settings › Slack — connect the org's Slack workspace once
 * (org owners and admins), see which one and by whom, disconnect. The callback page finishes Slack's install screen.
 *
 *   POST /v1/slack/get_install       { org_id }
 *   POST /v1/slack/start_install     { org_id }                → Slack's authorize page (top-level)
 *   POST /v1/slack/complete_install  { org_id, state, code? }  (the /slack/callback page)
 *   POST /v1/slack/remove_install    { org_id }
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { use_bff_read } from '@/lib/use_bff_read';
import { Banner } from '@/components/graphite/g_admin';
import { G_BTN, G_PRIMARY, use_post } from '@/components/graphite/g_agents';

export interface Slack_install {
	available: boolean;
	status: 'not_connected' | 'connected' | 'failed';
	team: { id: string; name: string; domain: string | null } | null;
	installed_by: { id: string; name: string } | null;
	installed_at: number | null;
	failed_at: number | null;
}

/** Why Slack's install didn't finish, in words. */
export function slack_failure_text(error: string | null): string {
	if (error === 'declined' || error === 'access_denied') return 'Slack wasn’t connected: the install was cancelled in Slack.';
	if (error === 'state_gone') return 'That Slack connection expired or was started elsewhere — click Add to Slack again.';
	return `Slack wasn’t connected${error ? ` (${error})` : ''} — try Add to Slack again.`;
}

/** Org settings › Slack. */
export function Slack_panel({ org_id, can_manage }: { org_id: string; can_manage: boolean }) {
	const post = use_post();
	const [sp] = useSearchParams();
	const read = use_bff_read<Slack_install>('/v1/slack/get_install', { org_id }, { fallback_error: 'Could not load Slack.' });
	const [busy, set_busy] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	const [confirm, set_confirm] = useState(false);
	const result = sp.get('slack');
	const s = read.data;

	async function add() {
		set_busy(true);
		set_error(null);
		const r = await post('/v1/slack/start_install', { org_id });
		if (!r.ok) { set_busy(false); set_error(r.error); return; }
		// Slack's own page, top-level (it refuses to be framed); it comes back to /slack/callback.
		window.location.assign(String((r.data as { authorize_url: string }).authorize_url));
	}
	async function disconnect() {
		set_busy(true);
		set_error(null);
		const r = await post('/v1/slack/remove_install', { org_id });
		set_busy(false);
		set_confirm(false);
		if (!r.ok) { set_error(r.error); return; }
		await read.reload();
	}

	return (
		<section aria-label="Slack" className="flex max-w-[640px] flex-col gap-3 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" data-testid="slack-panel">
			<div>
				<h2 className="text-[15px] font-semibold">Slack</h2>
				<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">Connect your Slack workspace once, and CliqHub can post to your Slack channels and message people — runs, teams and Hugs. CliqHub posts and messages; it doesn’t read your Slack.</p>
			</div>
			{result === 'connected' && s?.status === 'connected' ? <Banner tone="ok">Slack is connected.</Banner> : null}
			{result === 'failed' ? <Banner tone="bad">{slack_failure_text(sp.get('error'))}</Banner> : null}
			{error ? <Banner tone="bad">{error}</Banner> : null}
			{read.status === 'error' && !s ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{read.error}</p> : null}
			{!s && read.status !== 'error' ? <div className="h-[60px] animate-pulse rounded-lg bg-[var(--g-soft)]" aria-busy="true" aria-label="Loading" /> : null}
			{s && !s.available ? <p className="text-[12.5px] text-[var(--g-ink-3)]" data-testid="slack-unavailable">Slack isn’t set up on this CliqHub.</p> : null}
			{s?.available && s.status !== 'not_connected' && s.team ? (
				<div className="flex flex-wrap items-center gap-3" data-testid="slack-connected">
					<p className="min-w-0 flex-1 text-[13px]">
						{s.status === 'failed' ? <span className="text-[var(--g-bad)]">Slack stopped accepting CliqHub — </span> : 'Connected to '}
						<b>{s.team.name}</b>{s.team.domain ? <span className="text-[var(--g-ink-3)]"> ({s.team.domain})</span> : null}
						{s.installed_by ? <span className="text-[var(--g-ink-3)]"> · by {s.installed_by.name}</span> : null}
						{s.installed_at ? <span className="text-[var(--g-ink-3)]"> · {new Date(s.installed_at).toLocaleDateString()}</span> : null}
					</p>
					{can_manage && s.status === 'failed' ? <button type="button" disabled={busy} onClick={() => void add()} className={G_PRIMARY}>Reconnect</button> : null}
					{can_manage && !confirm ? <button type="button" disabled={busy} onClick={() => set_confirm(true)} className={G_BTN}>Disconnect…</button> : null}
					{can_manage && confirm ? (
						<span className="inline-flex items-center gap-2 text-[12px]">
							<span className="text-[var(--g-warn-text)]">Slack posts and messages stop at once.</span>
							<button type="button" disabled={busy} onClick={() => void disconnect()} className={G_BTN}>Disconnect</button>
							<button type="button" onClick={() => set_confirm(false)} className={G_BTN}>Cancel</button>
						</span>
					) : null}
				</div>
			) : null}
			{s?.available && s.status === 'not_connected' ? (
				can_manage ? (
					<div className="flex flex-col gap-2">
						<button type="button" disabled={busy} onClick={() => void add()} className={`${G_PRIMARY} self-start`} data-testid="slack-add">Add to Slack</button>
						<p className="text-[12px] text-[var(--g-ink-3)]" data-testid="slack-approval-note">If your Slack needs an admin to approve new apps, Slack asks them — once it’s approved, click Add to Slack again.</p>
					</div>
				) : <p className="text-[12.5px] text-[var(--g-ink-3)]">Not connected. An org owner or admin connects Slack.</p>
			) : null}
		</section>
	);
}

/**
 * `/slack/callback` — where Slack sends the browser back (signed in to CliqHub): finishes the install with Slack's
 * answer, then goes to the org's Slack settings with the result.
 */
export function Slack_callback_page() {
	const [sp] = useSearchParams();
	const navigate = useNavigate();
	const post = use_post();
	const started = useRef(false);
	const [error, set_error] = useState<string | null>(null);
	const state = sp.get('state') ?? '';
	// The org rides in the state Core made (`<org_id>.<random>`).
	const org_id = state.includes('.') ? state.slice(0, state.indexOf('.')) : '';

	useEffect(() => {
		if (started.current) return;
		started.current = true;
		if (!org_id) { set_error('This Slack link is incomplete — start again from Org settings › Slack.'); return; }
		const code = sp.get('code');
		void post('/v1/slack/complete_install', { org_id, state, ...(code ? { code } : {}) }).then((r) => {
			const back = (q: Record<string, string>) => navigate(`/orgs/${encodeURIComponent(org_id)}?${new URLSearchParams({ tab: 'slack', ...q })}`, { replace: true });
			if (!r.ok) return back({ slack: 'failed', error: r.code ?? 'error' });
			const d = r.data as { status: 'connected' | 'failed'; error: string | null };
			return back(d.status === 'connected' ? { slack: 'connected' } : { slack: 'failed', error: d.error ?? sp.get('error') ?? 'error' });
		});
	}, [org_id, state, sp, post, navigate]);

	return (
		<div className="grid min-h-[50vh] place-items-center px-6" data-testid="slack-callback">
			{error ? <Banner tone="bad">{error}</Banner> : <p className="text-[13px] text-[var(--g-ink-3)]" aria-busy="true">Connecting Slack…</p>}
		</div>
	);
}

/** The route module for `/slack/callback`. */
export function Component() {
	return <Slack_callback_page />;
}
