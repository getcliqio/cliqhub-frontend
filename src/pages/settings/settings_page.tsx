/**
 * Settings (Graphite) — your account. /settings?tab=profile|password|tokens|notifications|scopes
 *   profile   users/update_profile · your orgs (orgs/leave)
 *   password  users/change_password
 *   tokens    auth/get_tokens · generate_token · rotate_token · revoke_token (type user)
 *   notifications  notification_channels/get {mine} · update (add/remove a destination) · test — how to reach me
 *   scopes    orgs/get_scopes {user_id: me}
 * Org-wide settings moved: agents → /agents, channels/notifications → /notifications,
 * members/roles/Jira/A2A → Manage › Organization. Old ?tab= values redirect.
 */
import { Slack_dm_form, use_slack_orgs, type Slack_org } from '@/components/graphite/g_slack';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { useAuth, useAuthFetch } from '@/lib/auth_context';
import { use_overview } from '@/lib/overview';
import { use_bff_read } from '@/lib/use_bff_read';
import { ago, month_year } from '@/lib/admin';
import { Graphite_shell } from '@/components/graphite/graphite_shell';
import { Avatar, Banner, Empty_row, Pill, TABLE_WRAP, TH, TR } from '@/components/graphite/g_admin';
import { Org_status_pill } from '@/components/graphite/g_invites';
import { G_BTN, G_INPUT, G_PRIMARY, use_post } from '@/components/graphite/g_agents';
import { Secret_reveal } from '@/components/graphite/g_secret';
import { Sort_th, sort_rows, use_table_sort } from '@/components/graphite/g_sort';
import { ROW_OPENS, use_row_open } from '@/components/graphite/g_row';
import { draft_to_destination } from '@/pages/notification_center_page';
import { Switch } from '@/components/graphite/g_switch';
import { event_label } from '@/lib/notification_center';

type Tab = 'profile' | 'password' | 'tokens' | 'notifications' | 'scopes';
const TABS: Array<[Tab, string, string]> = [['profile', 'Profile', 'Account'], ['password', 'Password', 'Account'], ['tokens', 'Security', 'Account'], ['notifications', 'Notifications', 'Account'], ['scopes', 'My scopes', 'Publishing']];
/** Where the old /settings tabs went. */
export const LEGACY_SETTINGS_TAB: Record<string, string> = {
	security: '/settings?tab=password',
	access: '/settings?tab=tokens',
	agents: '/agents',
	channels: '/notifications?tab=channels',
	bindings: '/notifications',
	integrations: '/org?tab=integrations',
	mesh: '/org?tab=a2a',
	members: '/org',
	roles: '/org?tab=roles',
	organizations: '/realms',
	accounts: '/realms',
};
const G_DANGER = 'inline-flex items-center whitespace-nowrap rounded-md border border-[var(--g-bad-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--g-bad)] hover:bg-[var(--g-bad-soft)] disabled:opacity-40';

function Profile() {
	const row = use_row_open();
	const { user, refresh } = useAuth();
	const overview = use_overview();
	const post = use_post();
	const [name, set_name] = useState(user?.display_name ?? '');
	const [email, set_email] = useState(user?.email ?? '');
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [busy, set_busy] = useState(false);
	const [leaving, set_leaving] = useState<string | null>(null);
	if (!user) return null;
	const dirty = name.trim() !== (user.display_name ?? '') || email.trim() !== (user.email ?? '');
	async function save(e: FormEvent) {
		e.preventDefault();
		if (!name.trim()) { set_msg({ tone: 'bad', text: 'Display name is required.' }); return; }
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { set_msg({ tone: 'bad', text: 'Enter a valid email.' }); return; }
		const body: Record<string, string> = {};
		if (name.trim() !== user!.display_name) body.display_name = name.trim();
		if (email.trim() !== user!.email) body.email = email.trim();
		set_busy(true); set_msg(null);
		const r = await post('/v1/users/update_profile', body);
		set_busy(false);
		if (!r.ok) { set_msg({ tone: 'bad', text: r.error }); return; }
		set_msg({ tone: 'ok', text: 'Profile saved.' });
		await refresh();
	}
	async function leave(org_id: string, label: string) {
		set_busy(true);
		const r = await post('/v1/orgs/leave', { org_id });
		set_busy(false); set_leaving(null);
		set_msg(r.ok ? { tone: 'ok', text: `You left ${label}.` } : { tone: 'bad', text: r.error });
		if (r.ok) await overview.reload?.();
	}
	const orgs = overview.data?.orgs ?? [];
	return (
		<div className="flex max-w-[640px] flex-col gap-4">
			{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
			<form onSubmit={(e) => void save(e)} className="flex flex-col gap-3.5 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" aria-label="Profile">
				<div className="flex items-center gap-3.5"><Avatar name={user.display_name || user.username} size={48} /><div><b className="text-[16px]">{user.display_name || user.username}</b><div className="text-[12.5px] text-[var(--g-ink-3)]">@{user.username}{user.role === 'admin' ? ' · site admin' : ''}</div></div></div>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">Display name<input aria-label="Display name" value={name} onChange={(e) => set_name(e.target.value)} className={`${G_INPUT} w-full`} /></label>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">Email<input aria-label="Email" type="email" value={email} onChange={(e) => set_email(e.target.value)} className={`${G_INPUT} w-full`} /><span className="text-[11.5px] text-[var(--g-ink-3)]">Used for invites and notifications.</span></label>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">Username<input aria-label="Username" value={user.username} readOnly className={`${G_INPUT} w-full opacity-70`} /><span className="text-[11.5px] text-[var(--g-ink-3)]">Can’t be changed — it’s your personal scope @{user.username}.</span></label>
				<div><button type="submit" disabled={busy || !dirty} className={G_PRIMARY}>Save</button></div>
			</form>
			<section className="rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" aria-label="Organizations">
				<b className="text-[14px]">Organizations</b>
				<ul className="mt-3 flex flex-col gap-2.5">
					{orgs.map((o) => {
						const manager = o.role === 'owner' || o.role === 'admin';
						return (
							<li key={o.id} {...row({ to: manager ? `/orgs/${o.id}` : null })} className={`flex items-center gap-2.5 rounded-md px-1 ${manager ? ROW_OPENS : ''}`} data-testid={`my-org-${o.slug}`}>
								<Avatar name={o.display_name || o.slug} size={24} />
								<span>{o.display_name || o.slug}</span><span className="text-[12.5px] text-[var(--g-ink-3)]">{o.role}</span>{o.org_status !== 'active' ? <Org_status_pill status={o.org_status} /> : null}
								<span className="ml-auto flex gap-2">
									{manager ? <Link to={`/orgs/${o.id}`} className={G_BTN}>Manage</Link> : null}
									{o.slug !== user.username ? (leaving === o.id
										? <><button type="button" disabled={busy} onClick={() => void leave(o.id, o.display_name || o.slug)} className={G_DANGER}>Leave {o.display_name || o.slug}</button><button type="button" onClick={() => set_leaving(null)} className={G_BTN}>Cancel</button></>
										: <button type="button" onClick={() => set_leaving(o.id)} className={G_BTN}>Leave…</button>) : null}
								</span>
							</li>
						);
					})}
					{!orgs.length ? <li className="text-[12.5px] text-[var(--g-ink-3)]">Not in any organization.</li> : null}
				</ul>
			</section>
		</div>
	);
}

function Password() {
	const post = use_post();
	const [f, set_f] = useState({ cur: '', next: '', again: '' });
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [busy, set_busy] = useState(false);
	const mismatch = f.again.length > 0 && f.next !== f.again;
	async function save(e: FormEvent) {
		e.preventDefault();
		set_busy(true); set_msg(null);
		const r = await post('/v1/users/change_password', { current_password: f.cur, new_password: f.next });
		set_busy(false);
		if (!r.ok) { set_msg({ tone: 'bad', text: r.error }); return; }
		set_f({ cur: '', next: '', again: '' });
		set_msg({ tone: 'ok', text: 'Password changed.' });
	}
	return (
		<form onSubmit={(e) => void save(e)} className="flex max-w-[480px] flex-col gap-3.5 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" aria-label="Change password">
			{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
			{([['cur', 'Current password', 'current-password'], ['next', 'New password (8+ characters)', 'new-password'], ['again', 'Confirm new password', 'new-password']] as const).map(([k, l, ac]) => (
				<label key={k} className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">{l}<input aria-label={l} type="password" autoComplete={ac} value={f[k]} onChange={(e) => set_f({ ...f, [k]: e.target.value })} className={`${G_INPUT} w-full ${k === 'again' && mismatch ? 'border-[var(--g-bad-line)]' : ''}`} /></label>
			))}
			{mismatch ? <p className="text-[12px] text-[var(--g-bad)]">Passwords don’t match.</p> : null}
			<div><button type="submit" disabled={busy || !f.cur || f.next.length < 8 || f.next !== f.again} className={G_PRIMARY}>Change password</button></div>
		</form>
	);
}

interface Token_row { id: string; name: string; permissions?: { domains?: { orgs?: string[] | '*' } }; created_at: string; last_used_at: string | null }

function freshness(t: Token_row) {
	if (!t.last_used_at) return <Pill tone="muted">unused</Pill>;
	const days = (Date.now() - Date.parse(t.last_used_at)) / 864e5;
	return days > 90 ? <Pill tone="warn">stale · {Math.round(days)}d</Pill> : <Pill tone="ok">{ago(t.last_used_at)} ago</Pill>;
}

function Tokens() {
	const overview = use_overview();
	const post = use_post();
	const read = use_bff_read<{ tokens: Token_row[]; total?: number }>('/v1/auth/get_tokens', { type: 'user', limit: 100, offset: 0 }, { fallback_error: 'Could not load tokens.' });
	const [creating, set_creating] = useState(false);
	const [name, set_name] = useState('');
	const [orgs_sel, set_orgs_sel] = useState<string[]>([]);
	const [secret, set_secret] = useState<{ title: string; value: string } | null>(null);
	const [confirm, set_confirm] = useState<{ id: string; action: 'rotate' | 'revoke' } | null>(null);
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [busy, set_busy] = useState(false);
	const orgs = overview.data?.orgs ?? [];
	// Stored grants can be old: an org id may be a number (pre-UUID tokens) or the list a single value.
	const org_label = (id: unknown) => { const key = String(id); const o = orgs.find((x) => x.id === key); return o ? o.display_name || o.slug : key.slice(0, 8); };
	const works_in = (t: Token_row) => {
		const ids: unknown = t.permissions?.domains?.orgs;
		if (!ids || ids === '*') return 'All my orgs';
		const list = Array.isArray(ids) ? ids : [ids];
		return list.length && !list.includes('*') ? list.map((id) => org_label(id)).join(', ') : 'All my orgs';
	};
	async function create(e: FormEvent) {
		e.preventDefault();
		set_busy(true); set_msg(null);
		const r = await post('/v1/auth/generate_token', { type: 'user', name: name.trim(), ...(orgs_sel.length ? { permissions: { domains: { orgs: orgs_sel } } } : {}) });
		set_busy(false);
		if (!r.ok) { set_msg({ tone: 'bad', text: r.error }); return; }
		set_secret({ title: `${name.trim()} created`, value: String((r.data as { token?: string }).token ?? '') });
		set_creating(false); set_name(''); set_orgs_sel([]);
		void read.reload();
	}
	async function act(t: Token_row, action: 'rotate' | 'revoke') {
		set_busy(true); set_msg(null);
		const r = await post(`/v1/auth/${action}_token`, { type: 'user', token_id: t.id });
		set_busy(false); set_confirm(null);
		if (!r.ok) { set_msg({ tone: 'bad', text: r.error }); return; }
		if (action === 'rotate') set_secret({ title: `${t.name} rotated`, value: String((r.data as { token?: string }).token ?? '') });
		else set_msg({ tone: 'ok', text: `${t.name} revoked — anything using it stops working now.` });
		void read.reload();
	}
	// All of the caller's tokens are loaded (one page of 100), so sorting here is exact for any real account.
	const tsort = use_table_sort({ keys: ['name', 'works_in', 'created_at', 'last_used_at'], mode: 'client', param: 'tokens', first_dir: { created_at: 'desc', last_used_at: 'desc' } });
	const tokens = sort_rows(read.data?.tokens ?? [], tsort, {
		name: (t) => t.name, works_in: (t) => works_in(t), created_at: (t) => Date.parse(t.created_at) || null,
		last_used_at: (t) => (t.last_used_at ? Date.parse(t.last_used_at) : null),
	});
	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<p className="max-w-[640px] text-[12.5px] text-[var(--g-ink-3)]">For the <span className="g-mono">cliq</span> CLI and scripts — they act as you. Daemons use realm tokens instead (Realm › Settings › Tokens).</p>
				<button type="button" onClick={() => { set_creating(true); set_secret(null); }} className={`${G_PRIMARY} ml-auto`}><Plus className="h-3.5 w-3.5" /> New token</button>
			</div>
			{secret ? <Secret_reveal title={secret.title} secret={secret.value} env_name="CLIQ_TOKEN" on_done={() => set_secret(null)} /> : null}
			{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
			{creating ? (
				<form onSubmit={(e) => void create(e)} aria-label="New token" className="flex flex-col gap-3 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-4">
					<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">Name<input aria-label="Token name" value={name} onChange={(e) => set_name(e.target.value)} placeholder="laptop-cli" className={`${G_INPUT} w-[280px]`} /></label>
					<div className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">Works in
						<div className="flex flex-wrap gap-2">{orgs.map((o) => <label key={o.id} className="flex items-center gap-1.5 rounded-full border border-[var(--g-line)] px-3 py-1"><input type="checkbox" checked={orgs_sel.includes(o.id)} onChange={(e) => set_orgs_sel((p) => (e.target.checked ? [...p, o.id] : p.filter((x) => x !== o.id)))} />{o.display_name || o.slug}</label>)}</div>
						<span className="text-[11.5px] text-[var(--g-ink-3)]">{orgs_sel.length ? 'Only in the orgs you picked.' : 'Nothing picked = every org you belong to.'}</span>
					</div>
					<div className="flex gap-2"><button type="submit" disabled={busy || !name.trim()} className={G_PRIMARY}>Create token</button><button type="button" onClick={() => set_creating(false)} className={G_BTN}>Cancel</button></div>
				</form>
			) : null}
			<div className={TABLE_WRAP}>
				<table className="w-full text-[13px]">
					<thead><tr className="border-b border-[var(--g-line)]"><Sort_th sort={tsort} k="name" className={TH}>Name</Sort_th><Sort_th sort={tsort} k="works_in" className={TH}>Works in</Sort_th><Sort_th sort={tsort} k="created_at" className={TH}>Created</Sort_th><Sort_th sort={tsort} k="last_used_at" className={TH}>Last used</Sort_th><th className={TH} /></tr></thead>
					<tbody>
						{read.status === 'loading' ? <Empty_row cols={5}>Loading…</Empty_row> : null}
						{read.data && !tokens.length ? <Empty_row cols={5}>No access tokens yet.</Empty_row> : null}
						{tokens.map((t) => (
							<tr key={t.id} className={TR} data-testid={`token-${t.name}`}>
								<td className="g-mono px-4 py-2.5">{t.name}</td>
								<td className="px-4 text-[var(--g-ink-2)]">{works_in(t)}</td>
								<td className="px-4 text-[var(--g-ink-3)]">{month_year(t.created_at)}</td>
								<td className="px-4">{freshness(t)}</td>
								<td className="px-4 text-right">
									{confirm?.id === t.id ? (
										<span className="inline-flex items-center gap-2 text-[12px]">
											<span className="text-[var(--g-ink-3)]">{confirm.action === 'revoke' ? 'Anything using it stops working.' : 'The old value stops working.'}</span>
											<button type="button" disabled={busy} onClick={() => void act(t, confirm.action)} className={confirm.action === 'revoke' ? G_DANGER : G_PRIMARY}>{confirm.action === 'revoke' ? 'Revoke' : 'Rotate'}</button>
											<button type="button" onClick={() => set_confirm(null)} className={G_BTN}>Cancel</button>
										</span>
									) : (
										<span className="inline-flex gap-2"><button type="button" onClick={() => set_confirm({ id: t.id, action: 'rotate' })} className={G_BTN}>Rotate…</button><button type="button" onClick={() => set_confirm({ id: t.id, action: 'revoke' })} className={G_DANGER}>Revoke…</button></span>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

interface Scope_row { id: string; slug: string; display_name?: string; team_count?: number | string; org_id?: string | null }

/** Personal: the scope of the user's personal org (its slug is their username). */
const scope_kind = (s: Scope_row, username: string | undefined) => (s.slug === username ? 'personal' : 'org');

function Scopes() {
	const row = use_row_open();
	const { user } = useAuth();
	// orgs/get_scopes answers PagedData (`items`); `scopes` is kept for older BFFs.
	const read = use_bff_read<{ items?: Scope_row[]; scopes?: Scope_row[] }>('/v1/orgs/get_scopes', user ? { user_id: user.id, limit: 100 } : null, { fallback_error: 'Could not load your scopes.' });
	const ssort = use_table_sort({ keys: ['slug', 'type', 'teams'], mode: 'client', param: 'scopes', first_dir: { teams: 'desc' } });
	const rows = sort_rows(read.data?.items ?? read.data?.scopes ?? [], ssort, {
		slug: (s) => s.slug, type: (s) => scope_kind(s, user?.username), teams: (s) => Number(s.team_count ?? 0),
	});
	return (
		<div className="flex flex-col gap-3">
			<p className="text-[12.5px] text-[var(--g-ink-3)]">Namespaces you can publish teams under (<span className="g-mono">@scope/team</span>). Org scopes are managed in Manage › Organization › Scopes.</p>
			<div className={TABLE_WRAP}>
				<table className="w-full text-[13px]">
					<thead><tr className="border-b border-[var(--g-line)]"><Sort_th sort={ssort} k="slug" className={TH}>Scope</Sort_th><Sort_th sort={ssort} k="type" className={TH}>Type</Sort_th><Sort_th sort={ssort} k="teams" className={TH}>Teams</Sort_th><th className={TH} /></tr></thead>
					<tbody>
						{read.status === 'loading' ? <Empty_row cols={4}>Loading…</Empty_row> : null}
						{read.data && !rows.length ? <Empty_row cols={4}>No scopes.</Empty_row> : null}
						{rows.map((s) => (
							<tr key={s.id} {...row({ to: `/browse/s/${encodeURIComponent(s.slug)}` })} className={`${TR} ${ROW_OPENS}`}>
								<td className="g-mono px-4 py-2.5"><Link to={`/browse/s/${encodeURIComponent(s.slug)}`} className="hover:underline">@{s.slug}</Link></td>
								<td className="px-4 text-[var(--g-ink-3)]">{scope_kind(s, user?.username)}</td>
								<td className="g-mono px-4">{Number(s.team_count ?? 0)}</td>
								<td className="px-4 text-right"><Link to={`/browse/s/${encodeURIComponent(s.slug)}`} className="text-[12.5px] text-[var(--g-acc)]">View →</Link></td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

/** One of my destinations as I see it (my own, so in full — except secrets in URLs). */
function my_label(d: Record<string, unknown>, my_email: string | null): string {
	const host = (u: unknown) => { try { return `${new URL(String(u)).host}/…`; } catch { return String(u ?? ''); } };
	if (d.type === 'cliqhub') return 'Your CliqHub inbox';
	if (d.type === 'email') return d.account === true ? `${my_email ?? 'Your account email'} (your account email)` : String(d.address ?? '');
	if (d.type === 'slack_channel') return `Slack · #${String(d.name ?? d.channel_id ?? '')}`;
	if (d.type === 'slack_dm') return `Slack DMs · @${String(d.name ?? d.user_id ?? 'you')}`;
	if (d.type === 'webhook' || d.type === 'http') return host(d.url);
	return String(d.type);
}

/** My own on / off per event (Core: on my personal channel) and what reaches me. */
type Person = {
	my_runs_events: string[];
	settings: Array<{ scope: 'my_runs' | 'all'; event: string; state: 'on' | 'off' }>;
	reaches_me: Array<{ event: string; via: string[] }>;
};
type Person_change = Array<{ scope: 'my_runs' | 'all'; event: string; state: 'on' | 'off' | null }>;

const ROW_CLS = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_44px] items-center gap-3 border-b border-[var(--g-line-2)] px-4 py-2.5 last:border-b-0';

/** A Hug's events, in getHugs' words, each with what it means for you (PLAN-gethugs-partner-notifications.md). */
const HUG_EVENT_ROWS: Array<{ event: string; line: string }> = [
	{ event: 'hug.asked', line: 'A Hug asks for your input.' },
	{ event: 'hug.reminded', line: 'A Hug you haven’t answered yet is still waiting.' },
	{ event: 'hug.answered', line: 'Someone answered a Hug you were asked.' },
	{ event: 'hug.closed', line: 'A Hug you were asked was closed, with its outcome.' },
	{ event: 'hug.expired', line: 'A Hug you were asked expired.' },
	{ event: 'hug.cancelled', line: 'A Hug you were asked was cancelled.' },
];

/**
 * The person layer (PLAN-notification-layers D): "Runs I start" — about runs I started, one switch per event — and
 * "What reaches me" — each event that comes to me, with what it comes through; one switch for me everywhere I'm a
 * member; "+ add" brings in an event nobody sends me. My choice wins over the realm and the org, for me.
 */
function Person_layer({ person, save }: { person: Person; save: (c: Person_change) => Promise<string | null> }) {
	const [busy, set_busy] = useState(false);
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [adding, set_adding] = useState('');
	const [types, set_types] = useState<string[] | null>(null);
	const auth_fetch = useAuthFetch();
	const state = (scope: 'my_runs' | 'all', event: string) => person.settings.find((s) => s.scope === scope && s.event === event)?.state;

	async function apply(c: Person_change, done: string) {
		set_busy(true);
		set_msg(null);
		const err = await save(c);
		set_busy(false);
		set_msg(err ? { tone: 'bad', text: err } : { tone: 'ok', text: done });
	}
	async function open_add() {
		if (types) return;
		try {
			const res = await auth_fetch('/v1/events/types/list', { method: 'POST', body: '{}' });
			const body = await res.json() as { types?: string[] };
			set_types(body.types ?? []);
		} catch {
			set_types([]);
		}
	}

	// What reaches me: what comes to me, and what I brought in myself (on for me, though nothing sends it).
	const reach = new Map(person.reaches_me.map((r) => [r.event, r.via]));
	const mine_on = person.settings.filter((s) => s.scope === 'all' && s.state === 'on' && !reach.has(s.event)).map((s) => s.event);
	const mine_off = person.settings.filter((s) => s.scope === 'all' && s.state === 'off' && !reach.has(s.event)).map((s) => s.event);
	const reach_rows = [...person.reaches_me.map((r) => r.event), ...mine_on, ...mine_off];
	// A Hug's events have their own section (they come to you because a Hug asks you, not from a channel).
	const addable = (types ?? []).filter((t) => !reach_rows.includes(t) && !t.startsWith('hug.'));

	return (
		<>
			<section aria-label="Runs I start" className="flex flex-col gap-2 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" data-testid="runs-i-start">
				<div>
					<h2 className="text-[15px] font-semibold">Runs I start</h2>
					<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">About your own runs, wherever they run. CliqHub switched on the ones that mean trouble.</p>
				</div>
				<div className="overflow-hidden rounded-md border border-[var(--g-line)]">
					{person.my_runs_events.map((e) => {
						const on = state('my_runs', e) === 'on';
						return (
							<div key={e} className={ROW_CLS}>
								<div className="min-w-0"><b className="block text-[13px] font-semibold">{event_label(e)}</b><span className="g-mono text-[11px] text-[var(--g-ink-3)]">{e}</span></div>
								<span />
								<Switch on={on} label={`${event_label(e)} about my runs`} disabled={busy} on_change={(next) => void apply([{ scope: 'my_runs', event: e, state: next ? 'on' : 'off' }], `${event_label(e)} about your runs is ${next ? 'on' : 'off'}.`)} />
							</div>
						);
					})}
				</div>
			</section>
			<section aria-label="Hugs" className="flex flex-col gap-2 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" data-testid="hug-events">
				<div>
					<h2 className="text-[15px] font-semibold">Hugs</h2>
					<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">When a Hug asks you, CliqHub tells you — the way you chose above. Switch one off and it stops for you only.</p>
				</div>
				<div className="overflow-hidden rounded-md border border-[var(--g-line)]">
					{HUG_EVENT_ROWS.map(({ event: e, line }) => {
						const on = state('all', e) !== 'off';
						return (
							<div key={e} className={`${ROW_CLS} ${on ? '' : 'opacity-60'}`} data-testid={`hug-event-${e}`}>
								<div className="min-w-0"><b className="block text-[13px] font-semibold">{event_label(e)}</b><span className="text-[12px] text-[var(--g-ink-3)]">{line}</span></div>
								<span />
								<Switch on={on} label={`${event_label(e)} for me`} disabled={busy} on_change={(next) => void apply([{ scope: 'all', event: e, state: next ? null : 'off' }], `${event_label(e)} is ${next ? 'on' : 'off'} for you.`)} />
							</div>
						);
					})}
				</div>
			</section>
			<section aria-label="What reaches me" className="flex flex-col gap-2 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5" data-testid="reaches-me">
				<div>
					<h2 className="text-[15px] font-semibold">What reaches me</h2>
					<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">Everything else that comes to you from your org and realms. Switch one off and it stops for you only. “+ add” brings in an event nobody sends you.</p>
				</div>
				<div className="overflow-hidden rounded-md border border-[var(--g-line)]">
					{reach_rows.length === 0 ? <p className="px-4 py-3 text-[12.5px] text-[var(--g-ink-3)]">Nothing reaches you yet.</p> : null}
					{reach_rows.map((e) => {
						const via = reach.get(e);
						const mine_state = state('all', e);
						const on = via ? mine_state !== 'off' : mine_state === 'on';
						return (
							<div key={e} className={`${ROW_CLS} ${on ? '' : 'opacity-60'}`} data-testid={`reach-${e}`}>
								<div className="min-w-0"><b className="block text-[13px] font-semibold">{event_label(e)}</b><span className="g-mono text-[11px] text-[var(--g-ink-3)]">{e}</span></div>
								<div className="flex min-w-0 flex-wrap items-center gap-1">
									{via ? via.map((v) => <span key={v} className="rounded-md border border-[var(--g-line)] bg-[var(--g-soft)] px-2 py-px text-[12px]">{v}</span>) : <span className="text-[12px] text-[var(--g-ink-3)]">added by you</span>}
									{via && mine_state === 'off' ? <span className="text-[12px] text-[var(--g-ink-3)]">· off for you</span> : null}
								</div>
								<Switch
									on={on} label={`${event_label(e)} for me`} disabled={busy}
									on_change={(next) => void apply(
										// Back to what reaches me = follow the realm and org again; a brought-in event off = gone.
										[{ scope: 'all', event: e, state: via ? (next ? null : 'off') : (next ? 'on' : null) }],
										`${event_label(e)} is ${next ? 'on' : 'off'} for you.`,
									)}
								/>
							</div>
						);
					})}
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<select aria-label="Add an event" value={adding} onFocus={() => void open_add()} onChange={(e) => set_adding(e.target.value)} className={`${G_INPUT} w-auto`}>
						<option value="">+ add an event…</option>
						{addable.map((t) => <option key={t} value={t}>{event_label(t)}</option>)}
					</select>
					{adding ? <button type="button" disabled={busy} className={G_PRIMARY} onClick={() => { const e = adding; set_adding(''); void apply([{ scope: 'all', event: e, state: 'on' }], `${event_label(e)} now reaches you.`); }}>Add</button> : null}
				</div>
				{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
			</section>
		</>
	);
}

/**
 * How one org reaches me (PLAN-personal-destinations-per-org.md): my Slack DMs, emails and webhooks for that org — each
 * gets only its events. `org` null: ones for orgs I've left (nothing reaches them; they can be removed).
 */
function Org_reach({ org, slack, rows, on_add, on_remove, only = false }: {
	org: { id: string; name: string } | null;
	/** Your only org: shown as part of one list, without its own heading (nothing to tell apart). */
	only?: boolean;
	slack: Slack_org | null;
	rows: Array<{ i: number; type: string; label: string }>;
	on_add: (destination: Record<string, unknown>) => Promise<string | null>;
	on_remove: (i: number) => Promise<string | null>;
}) {
	const [type, set_type] = useState<'' | 'email' | 'webhook' | 'slack_dm'>('');
	const [value, set_value] = useState('');
	const [busy, set_busy] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	const has_dm = rows.some((r) => r.type === 'slack_dm');
	const reset = () => { set_type(''); set_value(''); set_error(null); };
	async function run(f: () => Promise<string | null>) {
		set_busy(true);
		const err = await f();
		set_busy(false);
		set_error(err);
		return err;
	}
	async function add() {
		if (!org || (type !== 'email' && type !== 'webhook')) return;
		if (!value.trim()) { set_error(type === 'email' ? 'Enter at least one address.' : 'Enter the URL.'); return; }
		if (!await run(() => on_add({ ...draft_to_destination({ type, value }), org_id: org.id }))) reset();
	}
	return (
		<div className={`flex flex-col gap-1.5 ${only ? '' : 'border-t border-[var(--g-line)] pt-3'}`} data-testid={org ? `reach-in-${org.id}` : 'reach-in-left'}>
			{only ? null : <h3 className="text-[13px] font-semibold">{org ? <>In {org.name}</> : 'Orgs you’ve left'}</h3>}
			{only ? null : org ? <p className="text-[11.5px] text-[var(--g-ink-3)]">These get only {org.name}’s events.</p> : <p className="text-[11.5px] text-[var(--g-ink-3)]">Nothing reaches these any more.</p>}
			{rows.length ? (
				<ul className="flex flex-col gap-1.5">
					{rows.map((d) => (
						<li key={d.i} className="flex items-center gap-2 rounded-md border border-[var(--g-line)] px-2.5 py-1.5 text-[13px]">
							<span className="min-w-0 flex-1 truncate">{d.label}{d.type === 'slack_dm' && slack ? <span className="text-[var(--g-ink-3)]"> · {slack.team}</span> : null}</span>
							<button type="button" disabled={busy} onClick={() => void run(() => on_remove(d.i))} className={G_BTN} aria-label={`Remove ${d.label}${org ? ` in ${org.name}` : ''}`}>Remove</button>
						</li>
					))}
				</ul>
			) : null}
			{org ? (
				<div className="flex flex-col gap-2">
					<select aria-label={`Add destination in ${org.name}`} value={type} onChange={(e) => { set_type(e.target.value as typeof type); set_value(''); set_error(null); }} className={G_INPUT}>
						<option value="">+ Add destination…</option>
						<option value="email">Email — To one or more addresses</option>
						<option value="webhook">Webhook — Send to another tool</option>
						{slack && !has_dm ? <option value="slack_dm">Slack DMs — Messages from CliqHub’s Slack app, to you</option> : null}
					</select>
					{!slack && !has_dm ? <p className="text-[12px] text-[var(--g-ink-3)]">Slack isn’t connected in {org.name}. An org admin connects it in Org settings › Slack.</p> : null}
					{type === 'email' || type === 'webhook' ? (
						<div className="flex flex-wrap items-end gap-2">
							<label className="min-w-[220px] flex-1 text-[12px]">
								<span className="mb-1 block text-[var(--g-ink-3)]">{type === 'email' ? 'To' : 'URL'}</span>
								<input autoFocus value={value} onChange={(e) => { set_value(e.target.value); set_error(null); }} onKeyDown={(e) => { if (e.key === 'Enter') void add(); }}
									placeholder={type === 'email' ? 'me@example.com, oncall@example.com' : 'https://…'} className={G_INPUT} />
							</label>
							<button type="button" disabled={busy} onClick={() => void add()} className={G_PRIMARY}>{busy ? 'Adding…' : 'Add'}</button>
							<button type="button" onClick={reset} className={G_BTN}>Cancel</button>
						</div>
					) : null}
					{type === 'slack_dm' && slack ? (
						<Slack_dm_form orgs={[slack]} on_add={async (org_id, user_id) => { const err = await on_add(draft_to_destination({ type: 'slack_dm', value: org_id, ...(user_id ? { user_id } : {}) })); if (!err) reset(); return err; }} />
					) : null}
				</div>
			) : null}
			{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error}</p> : null}
		</div>
	);
}

/** Settings › Notifications — how to reach me (my personal channel), and what reaches me. */
function My_notifications() {
	const { user } = useAuth();
	// Where you can add your Slack DMs: your orgs whose Slack is connected.
	const overview = use_overview();
	const slack_orgs = use_slack_orgs((overview.data?.orgs ?? []).filter((o) => o.status === 'ok'));
	const post = use_post();
	const read = use_bff_read<Array<{ id: string; name: string; destinations: Array<Record<string, unknown>>; person?: Person }>>('/v1/notification_channels/get', { mine: true }, { fallback_error: 'Could not load your notification settings.' });
	const mine = read.data?.[0] ?? null;
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	// Everywhere: in-app and your account email — they're you. Everything that leaves CliqHub names its org.
	const all = (mine?.destinations ?? []).map((d, i) => ({ d, i }));
	const org_of = (d: Record<string, unknown>) => (typeof d.org_id === 'string' && d.org_id ? d.org_id : null);
	const everywhere = all.filter(({ d }) => !org_of(d));
	const has_account_email = everywhere.some(({ d }) => d.type === 'email' && d.account === true);
	const my_orgs = (overview.data?.orgs ?? []).filter((o) => o.status === 'ok');
	const row = ({ d, i }: { d: Record<string, unknown>; i: number }) => ({ i, type: String(d.type), label: my_label(d, user?.email ?? null) });
	const rows_in = (org_id: string) => all.filter(({ d }) => org_of(d) === org_id).map(row);
	const rows_left = all.filter(({ d }) => { const o = org_of(d); return o !== null && !my_orgs.some((m) => m.id === o); }).map(row);
	const remove_at = (i: number) => change({ remove_destination: { index: i, type: String(all[i]!.d.type) } });
	// One org (and nothing left over from another): one list — "Everywhere" and "In <org>" would say the same thing.
	const only = my_orgs.length === 1 && !rows_left.length;
	const [everywhere_busy, set_everywhere_busy] = useState(false);
	const [everywhere_error, set_everywhere_error] = useState<string | null>(null);
	async function everywhere_do(f: () => Promise<string | null>) {
		set_everywhere_busy(true);
		set_everywhere_error(await f());
		set_everywhere_busy(false);
	}
	const change = async (change: Record<string, unknown>): Promise<string | null> => {
		if (!mine) return 'Your channel isn’t loaded yet.';
		set_msg(null);
		const r = await post('/v1/notification_channels/update', { id: mine.id, ...change });
		if (!r.ok) return r.error;
		await read.reload();
		return null;
	};
	async function test() {
		if (!mine) return;
		set_msg(null);
		const r = await post('/v1/notification_channels/test', { id: mine.id });
		if (!r.ok) { set_msg({ tone: 'bad', text: r.error }); return; }
		const d = r.data as { delivered?: number; errors?: string[] } | null;
		set_msg(d?.errors?.length ? { tone: 'bad', text: `Sent to ${d.delivered ?? 0}; ${d.errors.join('; ')}` } : { tone: 'ok', text: `Test sent to ${d?.delivered ?? 0} destination${d?.delivered === 1 ? '' : 's'}.` });
	}
	return (
		<div className="flex flex-col gap-4">
			<section aria-label="How to reach me" className="flex flex-col gap-3 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-5">
				<div>
					<h2 className="text-[15px] font-semibold">How to reach me</h2>
					<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">Your personal channel{mine ? <> <span className="g-mono text-[var(--g-ink-2)]">{mine.name}</span></> : null} — one for your whole account, in every org you’re in. Anything meant for you comes here: “All org members”, “All realm members”, reviews, and any channel that names you.</p>
				</div>
				{read.status === 'error' && !read.data ? <Banner tone="bad">{read.error}</Banner> : null}
				{read.status === 'loading' && !read.data ? <div className="h-[120px] animate-pulse rounded-lg bg-[var(--g-soft)]" aria-busy="true" aria-label="Loading" /> : null}
				{mine ? (
					<div data-testid="my-destinations" className="flex flex-col gap-1.5">
						{only ? null : <h3 className="text-[13px] font-semibold">Everywhere</h3>}
						{only ? null : <p className="text-[11.5px] text-[var(--g-ink-3)]">In every org you’re in.</p>}
						<ul className="flex flex-col gap-1.5">
							{everywhere.map((e) => {
								const r = row(e);
								return (
									<li key={e.i} className="flex items-center gap-2 rounded-md border border-[var(--g-line)] px-2.5 py-1.5 text-[13px]">
										<span className="min-w-0 flex-1 truncate">{r.label}</span>
										{r.type === 'cliqhub'
											? <span className="text-[12px] text-[var(--g-ink-3)]" aria-label="Always on — you always get it in your CliqHub inbox">Always on</span>
											: <button type="button" disabled={everywhere_busy} onClick={() => void everywhere_do(() => remove_at(e.i))} className={G_BTN} aria-label={`Remove ${r.label}`}>Remove</button>}
									</li>
								);
							})}
						</ul>
						{!has_account_email ? <div><button type="button" disabled={everywhere_busy} onClick={() => void everywhere_do(() => change({ add_destinations: [{ type: 'email', account: true }] }))} className={G_BTN}>+ Add your account email</button></div> : null}
						{everywhere_error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{everywhere_error}</p> : null}
					</div>
				) : null}
				{mine ? my_orgs.map((o) => (
					<Org_reach
						key={o.id} org={{ id: o.id, name: o.display_name }} slack={slack_orgs.find((x) => x.id === o.id) ?? null}
						rows={rows_in(o.id)} only={only}
						on_add={(d) => change({ add_destinations: [d] })}
						on_remove={remove_at}
					/>
				)) : null}
				{mine && rows_left.length ? <Org_reach org={null} slack={null} rows={rows_left} on_add={async () => null} on_remove={remove_at} /> : null}
				{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
				{mine ? <div><button type="button" onClick={() => void test()} className={G_BTN}>Send test</button></div> : null}
			</section>
			{mine?.person ? <Person_layer person={mine.person} save={(person_settings) => change({ person_settings })} /> : null}
		</div>
	);
}

export function Component() {
	const overview = use_overview();
	const [sp, set_sp] = useSearchParams();
	const raw = sp.get('tab') ?? 'profile';
	if (LEGACY_SETTINGS_TAB[raw]) return <Navigate to={LEGACY_SETTINGS_TAB[raw]} replace />;
	const tab = (TABS.some(([k]) => k === raw) ? raw : 'profile') as Tab;
	const groups = [...new Set(TABS.map((t) => t[2]))];
	return (
		<Graphite_shell data={overview.data} title="Settings">
			<div className="flex flex-col gap-4 px-7 py-6">
				<div><h1 className="text-[22px] font-semibold tracking-tight">Settings</h1><p className="mt-1 text-[13px] text-[var(--g-ink-3)]">Your account. Org-wide settings live under Manage › Organization.</p></div>
				<div className="flex flex-col gap-6 md:flex-row">
					<nav aria-label="Settings" className="flex w-full shrink-0 flex-col gap-0.5 md:w-[200px]">
						{groups.map((g) => (
							<div key={g}>
								<div className="px-2.5 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--g-ink-3)]">{g}</div>
								{TABS.filter((t) => t[2] === g).map(([k, l]) => (
									<button key={k} type="button" aria-current={tab === k ? 'page' : undefined} onClick={() => set_sp(k === 'profile' ? {} : { tab: k }, { replace: true })} className={`block w-full rounded-lg px-2.5 py-[7px] text-left text-[13px] ${tab === k ? 'bg-[var(--g-hover)] text-white shadow-[inset_2px_0_0_var(--g-acc)]' : 'text-[var(--g-ink-2)] hover:bg-[var(--g-soft)]'}`}>{l}</button>
								))}
							</div>
						))}
					</nav>
					<div className="min-w-0 flex-1">
						{tab === 'profile' ? <Profile /> : tab === 'password' ? <Password /> : tab === 'tokens' ? <Tokens /> : tab === 'notifications' ? <My_notifications /> : <Scopes />}
					</div>
				</div>
			</div>
		</Graphite_shell>
	);
}
