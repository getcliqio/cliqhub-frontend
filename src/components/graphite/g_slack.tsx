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
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Lock } from 'lucide-react';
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

/** One Slack channel the app can post in. */
export interface Slack_channel { id: string; name: string; is_private: boolean }

/**
 * The org's Slack channels to pick from (a channel destination, PLAN-cliqhub-slack-app.md step 2): search, how many,
 * Refresh from Slack (a private channel shows once the app is invited to it). Not connected: says where to connect.
 */
export function Slack_channel_picker({ org_id, taken, on_pick }: { org_id: string; taken: string[]; on_pick: (c: Slack_channel) => Promise<void> }) {
	const post = use_post();
	const [q, set_q] = useState('');
	const [data, set_data] = useState<{ items: Slack_channel[]; total: number } | null>(null);
	const [error, set_error] = useState<{ code: string | null; text: string } | null>(null);
	const [busy, set_busy] = useState(false);
	const load = async (refresh = false) => {
		set_busy(true);
		const r = await post('/v1/slack/get_channels', { org_id, ...(refresh ? { refresh: true } : {}) });
		set_busy(false);
		if (!r.ok) { set_error({ code: r.code, text: r.error }); return; }
		set_error(null);
		set_data(r.data as { items: Slack_channel[]; total: number });
	};
	const first = useRef(false);
	useEffect(() => { if (!first.current) { first.current = true; void load(); } });
	if (error?.code === 'slack_not_connected') {
		return <p className="text-[12.5px] text-[var(--g-ink-3)]" data-testid="slack-picker-not-connected">Slack isn’t connected. An org admin connects it in <Link to={`/orgs/${encodeURIComponent(org_id)}?tab=slack`} className="text-[var(--g-acc)] hover:underline">Org settings › Slack</Link>.</p>;
	}
	const shown = (data?.items ?? []).filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase().replace(/^#/, '')));
	return (
		<div className="flex flex-col gap-2" data-testid="slack-picker">
			<div className="flex items-center gap-2">
				<input autoFocus aria-label="Search Slack channels" value={q} onChange={(e) => set_q(e.target.value)} placeholder="Search Slack channels…" className="min-w-0 flex-1 rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 py-1.5 text-[13px]" />
				<button type="button" disabled={busy} onClick={() => void load(true)} className={G_BTN}>Refresh from Slack</button>
			</div>
			{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error.text}</p> : null}
			{data ? <p className="text-[11.5px] text-[var(--g-ink-3)]" data-testid="slack-picker-count">{data.total} channel{data.total === 1 ? '' : 's'} CliqHub can post in. A private one shows once you invite CliqHub to it in Slack.</p> : null}
			{!data && !error ? <div className="h-[80px] animate-pulse rounded-md bg-[var(--g-soft)]" aria-busy="true" aria-label="Loading" /> : null}
			<ul className="flex max-h-[220px] flex-col overflow-auto rounded-md border border-[var(--g-line)]" aria-label="Slack channels">
				{shown.map((c) => {
					const have = taken.includes(`Slack · #${c.name}`) || taken.includes(`#${c.name}`);
					return (
						<li key={c.id}>
							<button type="button" disabled={busy || have} onClick={() => void on_pick(c)} className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--g-soft)] disabled:opacity-50">
								{c.is_private ? <Lock aria-label="Private" className="h-3 w-3" /> : <span className="text-[var(--g-ink-3)]">#</span>}
								<span className="min-w-0 flex-1 truncate">{c.name}</span>
								{have ? <span className="text-[11px] text-[var(--g-ink-3)]">added</span> : null}
							</button>
						</li>
					);
				})}
				{data && !shown.length ? <li className="px-2.5 py-2 text-[12.5px] text-[var(--g-ink-3)]">No channel matches.</li> : null}
			</ul>
		</div>
	);
}

/** An org whose Slack is connected (for adding your Slack DMs there). */
export interface Slack_org { id: string; name: string; team: string }

/** Your orgs whose Slack is connected (Org settings › Slack), read once each. */
export function use_slack_orgs(orgs: Array<{ id: string; display_name: string }>): Slack_org[] {
	const post = use_post();
	const [found, set_found] = useState<Slack_org[]>([]);
	const key = orgs.map((o) => o.id).join(',');
	useEffect(() => {
		let live = true;
		void Promise.all(orgs.map(async (o) => {
			const r = await post('/v1/slack/get_install', { org_id: o.id });
			const d = r.ok ? r.data as Slack_install : null;
			return d?.available && d.status === 'connected' && d.team ? [{ id: o.id, name: o.display_name, team: d.team.name }] : [];
		})).then((lists) => { if (live) set_found(lists.flat()); });
		return () => { live = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps -- read again only when the orgs change
	}, [key]);
	return found;
}

/**
 * Adding your Slack DMs (PLAN-cliqhub-slack-app.md step 3): in one org's Slack (picked when you have several) — matched by
 * your account email, or, when no one there has it, your Slack account picked from its people.
 */
export function Slack_dm_form({ orgs, on_add }: { orgs: Slack_org[]; on_add: (org_id: string, user_id?: string) => Promise<string | null> }) {
	const post = use_post();
	const [org_id, set_org_id] = useState(orgs[0]?.id ?? '');
	const [busy, set_busy] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	const [picking, set_picking] = useState(false);
	const [q, set_q] = useState('');
	const [people, set_people] = useState<Array<{ id: string; name: string; real_name: string | null }> | null>(null);
	const org = orgs.find((o) => o.id === org_id);
	async function add(user_id?: string) {
		set_busy(true);
		set_error(null);
		const err = await on_add(org_id, user_id);
		set_busy(false);
		if (err) { set_error(err); if (!user_id) void pick(); }
	}
	async function pick() {
		set_picking(true);
		const r = await post('/v1/slack/get_people', { org_id });
		if (r.ok) set_people((r.data as { items: Array<{ id: string; name: string; real_name: string | null }> }).items);
		else set_error(r.error);
	}
	const shown = (people ?? []).filter((p) => !q.trim() || `${p.name} ${p.real_name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
	return (
		<div className="flex flex-col gap-2" data-testid="slack-dm-form">
			{orgs.length > 1 ? (
				<select aria-label="Which org’s Slack" value={org_id} onChange={(e) => { set_org_id(e.target.value); set_people(null); set_picking(false); set_error(null); }} className="rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 py-1.5 text-[13px]">
					{orgs.map((o) => <option key={o.id} value={o.id}>{o.name} — {o.team}</option>)}
				</select>
			) : null}
			<p className="text-[12px] text-[var(--g-ink-3)]">{org ? <>Messages from CliqHub’s app in <b>{org.team}</b>, for {org.name}’s events — under Apps in Slack.</> : null} We find you by your account email.</p>
			<div className="flex flex-wrap gap-2">
				<button type="button" disabled={busy || !org_id} onClick={() => void add()} className={G_PRIMARY}>{busy ? 'Adding…' : 'Add'}</button>
				{!picking ? <button type="button" disabled={busy || !org_id} onClick={() => void pick()} className={G_BTN}>Pick my Slack account</button> : null}
			</div>
			{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error}</p> : null}
			{picking ? (
				<div className="flex flex-col gap-1.5" data-testid="slack-people">
					<input aria-label="Search Slack people" value={q} onChange={(e) => set_q(e.target.value)} placeholder="Find yourself in Slack…" className="rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 py-1.5 text-[13px]" />
					{!people && !error ? <div className="h-[60px] animate-pulse rounded-md bg-[var(--g-soft)]" aria-busy="true" aria-label="Loading" /> : null}
					<ul className="flex max-h-[200px] flex-col overflow-auto rounded-md border border-[var(--g-line)]" aria-label="Slack people">
						{shown.map((p) => (
							<li key={p.id}><button type="button" disabled={busy} onClick={() => void add(p.id)} className="flex w-full gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--g-soft)]"><b className="font-semibold">{p.name}</b>{p.real_name && p.real_name !== p.name ? <span className="text-[var(--g-ink-3)]">{p.real_name}</span> : null}</button></li>
						))}
						{people && !shown.length ? <li className="px-2.5 py-2 text-[12.5px] text-[var(--g-ink-3)]">No one matches.</li> : null}
					</ul>
				</div>
			) : null}
		</div>
	);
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
