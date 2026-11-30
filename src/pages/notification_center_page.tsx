/**
 * Notification pieces shared by Org settings › Notifications and a realm's Settings › Notifications
 * (components/graphite/g_notifications.tsx): the channels list with its details panel and the New
 * channel drawer, the side-panel Drawer, and the built-in messages list. Channel writes are the
 * existing Core routes (notification_channels create/update/remove/test).
 *
 * The route `/notifications` (the old Events page) now redirects to where notifications live.
 */
import { Slack_channel_picker, Slack_dm_form, type Slack_org } from '@/components/graphite/g_slack';
import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { Check, Lock, Plus, X } from 'lucide-react';
import { useAuthFetch } from '@/lib/auth_context';
import { use_overview } from '@/lib/overview';
import { api_message } from '@/lib/use_bff_read';
import type { View_scope } from '@/lib/view_scope';
import {
	can_edit_channel,
	channel_description,
	channel_display_name,
	channel_team_name,
	can_edit_org_channels,
	can_edit_realm,
	event_label,
	EXTERNAL_DESTINATION_TYPES,
	hug_use_labels,
	type Notif_channel,
	type Notification_center_data,
} from '@/lib/notification_center';
import { ROW_ACTION_CLS } from '@/components/graphite/g_kinds';
import { Send_to_drawer } from '@/components/graphite/g_send_to';
import { Switch } from '@/components/graphite/g_switch';
import { ROW_OPENS, use_row_open } from '@/components/graphite/g_row';

const INPUT = 'h-9 w-full rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 text-[13px] text-[var(--g-ink)] outline-none focus:border-[var(--g-acc-line)]';
const PRIMARY = 'rounded-md bg-[var(--g-acc)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--g-on-acc)] hover:bg-[var(--g-acc-hover)] disabled:opacity-50';
const LABEL = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--g-ink-3)]';

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */

const DEST_GLYPH: Record<string, string> = { slack_channel: '#', slack_dm: 'S', email: '@', webhook: '↗', http: '↗', jira: 'J', cliqhub: '◉', channel_ref: '→' };

/** The built-ins that reach every member, each the way they chose (their personal channel). */
const MEMBERS_KEYS: ReadonlySet<string> = new Set(['org.in_app', 'realm.members']);

function Dest_icons({ destinations }: { destinations: Array<{ type: string; label: string }> }) {
	return (
		<span className="inline-flex gap-1">
			{destinations.map((d, i) => (
				<span key={i} title={d.label} aria-label={d.label} className="grid h-[18px] w-[18px] place-items-center rounded border border-[var(--g-line)] bg-[var(--g-soft)] text-[10px] font-bold text-[var(--g-ink-2)]">
					{DEST_GLYPH[d.type] ?? '·'}
				</span>
			))}
		</span>
	);
}

function Event_cell({ selector, tag }: { selector: string; tag?: React.ReactNode }) {
	return (
		<div className="min-w-0">
			<b className="flex items-center gap-1.5 truncate text-[13px] font-semibold">{event_label(selector)}{tag}</b>
			<span className="g-mono block truncate text-[11px] text-[var(--g-ink-3)]">{selector}</span>
		</div>
	);
}

function use_post() {
	const auth_fetch = useAuthFetch();
	return async (path: string, body: Record<string, unknown>): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> => {
		try {
			const res = await auth_fetch(path, { method: 'POST', body: JSON.stringify(body) });
			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.ok) return { ok: false, error: api_message(payload, 'Request failed') };
			return { ok: true, data: payload.data ?? payload };
		} catch {
			return { ok: false, error: 'Network error — check your connection.' };
		}
	};
}

/** Channels that belong in the current view. Realm view includes the org's channels. */
export function in_view_channel(c: Notif_channel, scope: View_scope): boolean {
	if (scope.kind === 'all') return true;
	if (scope.kind === 'org') return c.owner.org_id === scope.org.id;
	return c.owner.org_id === scope.realm.org_id && (c.owner.kind !== 'realm' || c.owner.realm_id === scope.realm.id);
}

export function Drawer({ title, on_close, children, label }: { title: string; on_close: () => void; children: React.ReactNode; label: string }) {
	return (
		<div className="fixed inset-0 z-50 flex justify-end bg-[var(--g-backdrop)]" role="dialog" aria-label={label} onMouseDown={(e) => { if (e.target === e.currentTarget) on_close(); }}>
			<div className="flex h-full w-[560px] max-w-full flex-col gap-5 overflow-y-auto border-l border-[var(--g-line-strong)] bg-[var(--g-panel)] px-7 py-6 shadow-[var(--g-drawer-shadow)]">
				<div className="flex items-center">
					<h2 className="text-[18px] font-semibold">{title}</h2>
					<button type="button" onClick={on_close} aria-label="Close" className="ml-auto text-[var(--g-ink-3)] hover:text-[var(--g-ink)]"><X className="h-4 w-4" /></button>
				</div>
				{children}
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Channels                                                            */

/** What a channel name may use (Core's rule): letters, digits, - and _, up to 64. */
const CHANNEL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A destination being added; for `channel_ref` the value is a channel's or a person's name; for `slack_channel` the
 * Slack channel's id, with its `name` (picked from the org's Slack, PLAN-cliqhub-slack-app.md).
 */
export type Dest_draft = { type: 'cliqhub' | 'slack_channel' | 'slack_dm' | 'email' | 'webhook' | 'channel_ref'; value: string; name?: string; user_id?: string };

/** A comma-separated address list, tidied (empty → undefined). */
function addresses(v: string | undefined): string | undefined {
	const list = (v ?? '').split(',').map((a) => a.trim()).filter(Boolean);
	return list.length ? list.join(', ') : undefined;
}

export function draft_to_destination(d: Dest_draft): Record<string, unknown> {
	if (d.type === 'slack_channel') return { type: 'slack_channel', channel_id: d.value.trim(), ...(d.name ? { name: d.name } : {}) };
	// Your Slack DMs, in the org `value`: matched by your email, or the account you picked (`user_id`).
	if (d.type === 'slack_dm') return { type: 'slack_dm', org_id: d.value, ...(d.user_id ? { user_id: d.user_id } : {}) };
	if (d.type === 'email') return { type: 'email', address: addresses(d.value) ?? '' };
	if (d.type === 'webhook') return { type: 'webhook', url: d.value.trim() };
	if (d.type === 'channel_ref') return { type: 'channel_ref', name: d.value.trim() };
	return { type: 'cliqhub' };
}

/** A channel's description in its drawer: shown, and edited in place by those who can change the channel. */
function Channel_description({ channel, editable, save }: { channel: Notif_channel; editable: boolean; save: (description: string | null) => Promise<boolean> }) {
	const [value, set_value] = useState(channel.description ?? '');
	const [busy, set_busy] = useState(false);
	// A built-in channel's own text is in its lock note, below — not repeated here.
	const shown = channel.description;
	if (!editable) return shown ? <p className="text-[12.5px] text-[var(--g-ink-2)]" data-testid="channel-description-view">{shown}</p> : null;
	const changed = value.trim() !== (channel.description ?? '');
	return (
		<div>
			<label className={LABEL} htmlFor="nc-description">Description <span className="font-normal normal-case">(optional)</span></label>
			<div className="flex gap-2">
				<input id="nc-description" value={value} maxLength={200} onChange={(e) => set_value(e.target.value)} placeholder="What this channel is for" className={INPUT} />
				{changed ? <button type="button" disabled={busy} onClick={async () => { set_busy(true); await save(value.trim() || null); set_busy(false); }} className={PRIMARY}>Save</button> : null}
			</div>
		</div>
	);
}

export function Channels_tab({ data, scope, reload, realm_filter }: { data: Notification_center_data; scope: Exclude<View_scope, { kind: 'all' }>; reload: () => Promise<void>; realm_filter?: React.ReactNode }) {
	const row = use_row_open();
	const post = use_post();
	const [search] = useSearchParams();
	// Deep link from the inbox ("Fix channel").
	const [open_id, set_open_id] = useState<string | null>(() => search.get('channel'));
	const [creating, set_creating] = useState(false);
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [confirm_delete, set_confirm_delete] = useState(false);
	// Built-in channels first (they're everyone's), then by name.
	const channels = data.channels.filter((c) => in_view_channel(c, scope))
		.sort((a, b) => Number(Boolean(b.system_key || b.locked)) - Number(Boolean(a.system_key || a.locked)) || a.name.localeCompare(b.name));
	/** Where a channel belongs: the org, or which realm ("This realm" in that realm's own view). */
	const belongs = (c: Notif_channel) => c.owner.kind === 'org' ? 'Org'
		: c.owner.kind === 'personal' ? 'A person'
			: scope.kind === 'realm' && c.owner.realm_id === scope.realm.id ? 'Realm' : `Realm · ${c.owner.realm_slug ?? 'unknown'}`;
	const open = channels.find((c) => c.id === open_id) ?? null;

	async function act(path: string, body: Record<string, unknown>, done: string) {
		set_msg(null);
		const res = await post(path, body);
		if (!res.ok) { set_msg({ tone: 'bad', text: res.error }); return false; }
		if (path.endsWith('/test')) {
			const d = res.data as { delivered?: number; errors?: string[] };
			set_msg(d.errors?.length ? { tone: 'bad', text: `Delivered to ${d.delivered ?? 0}; ${d.errors.join('; ')}` } : { tone: 'ok', text: `Test delivered to ${d.delivered ?? 0} destination${d.delivered === 1 ? '' : 's'}.` });
		} else {
			set_msg({ tone: 'ok', text: done });
		}
		await reload();
		return true;
	}

	/** One destination added or removed — the BFF fills in the rest of the list (the page only has it masked). */
	async function change_destinations(c: Notif_channel, change: Record<string, unknown>, done: string): Promise<string | null> {
		set_msg(null);
		const owner = c.owner.kind === 'realm' ? { realm_id: c.owner.realm_id } : { org_id: c.owner.org_id };
		const res = await post('/v1/notification_channels/update', { id: c.id, ...owner, ...change });
		if (!res.ok) return res.error;
		// What the change did to Hugs (adding external destinations makes it not huggable).
		const warnings = ((res.data as { hug_warnings?: string[] } | null)?.hug_warnings ?? []);
		set_msg({ tone: 'ok', text: [done, ...warnings].join(' ') });
		await reload();
		return null;
	}

	return (
		<div className="flex min-w-0 flex-col gap-4">
			<div className="flex min-w-0 flex-col gap-4">
				<div className="flex flex-wrap items-center gap-2">
					{realm_filter}
					<p className="text-[13px] text-[var(--g-ink-3)]">Named places messages go. One channel can fan out to several destinations.</p>
					{data.orgs.some((o) => o.status === 'ok' && can_edit_org_channels(data, o.id)) || data.realms.some((r) => can_edit_realm(data, r.id))
						? <button type="button" onClick={() => set_creating(true)} className={`${PRIMARY} ml-auto inline-flex items-center gap-1.5`}><Plus className="h-3.5 w-3.5" aria-hidden />New channel</button>
						: null}
				</div>
				{msg && !open ? <p role={msg.tone === 'bad' ? 'alert' : 'status'} className={`text-[12.5px] ${msg.tone === 'bad' ? 'text-[var(--g-bad)]' : 'text-[var(--g-ok)]'}`}>{msg.text}</p> : null}
				<div className="overflow-x-auto rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]">
					{channels.length === 0 ? (
						<p className="px-4 py-10 text-center text-[13px] text-[var(--g-ink-3)]">No channels in this view yet.</p>
					) : (
						<table className="w-full text-left text-[12.5px]">
							<thead>
								<tr className="border-b border-[var(--g-line)] text-[10.5px] uppercase tracking-[0.07em] text-[var(--g-ink-3)]">
									<th className="px-4 py-2.5 font-semibold">Name</th>
									<th className="px-4 py-2.5 font-semibold">Description</th>
									<th className="px-4 py-2.5 font-semibold">Huggable</th>
									<th className="px-4 py-2.5 font-semibold">Belongs to</th>
									<th className="px-4 py-2.5 font-semibold">On</th>
								</tr>
							</thead>
							<tbody>
								{channels.map((c) => (
									<tr
										key={c.id}
										{...row({ on_open: () => { set_open_id(c.id); set_msg(null); set_confirm_delete(false); } })}
										className={`border-b border-[var(--g-line-2)] last:border-b-0 hover:bg-[var(--g-soft)] ${ROW_OPENS} ${open_id === c.id ? 'bg-[var(--g-soft)]' : ''}`}
										data-testid={`channel-${c.id}`}
									>
										{/* The name a team's YAML uses (hug: { channels: [...] }). */}
										<td className="whitespace-nowrap px-4 py-2.5">
											<span className="g-mono font-semibold" data-testid="channel-name">{channel_team_name(c)}</span>
											{c.locked ? <span title={c.lock_reason ?? 'Built in'}><Lock aria-label="Built in" className="ml-1.5 inline h-3 w-3 text-[var(--g-ink-3)]" /></span> : null}
										</td>
										<td className="max-w-[260px] truncate px-4 py-2.5 text-[var(--g-ink-3)]" title={channel_description(c) ?? undefined} data-testid="channel-description">{channel_description(c) ?? ''}</td>
										<td className="px-4 py-2.5" data-testid="channel-huggable">
											{c.owner.kind === 'personal' ? null : c.huggable?.ok === false
												? <span title={`Not huggable: ${c.huggable.reason ?? 'has external destinations (email, Slack channel or webhook)'}`} aria-label="Not huggable" className="text-[var(--g-ink-4)]">—</span>
												: <span title="Huggable: Hugs can ask it" aria-label="Huggable"><Check aria-hidden className="h-3.5 w-3.5 text-[var(--g-ok)]" /></span>}
										</td>
										<td className="whitespace-nowrap px-4 py-2.5 text-[var(--g-ink-2)]" data-testid="belongs-to">{belongs(c)}</td>
										<td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
											{c.locked
												? <span title={c.lock_reason ?? 'Built in — always on'}><Lock aria-label="Built in" className="h-3 w-3 text-[var(--g-ink-3)]" /></span>
												: <Switch on={c.enabled} label={`${c.name} on`} disabled={!can_edit_channel(data, c)} on_change={(next) => void act('/v1/notification_channels/update', { id: c.id, enabled: next }, next ? `${c.name} is on.` : `${c.name} is off — nothing is sent to it.`)} />}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</div>
			</div>

			{open ? (
				<Drawer title={channel_team_name(open)} label={`Channel ${open.name}`} on_close={() => { set_open_id(null); set_msg(null); set_confirm_delete(false); }}>
					<div className="flex flex-col gap-3.5" data-testid="channel-drawer">
						<p className="text-[12.5px] text-[var(--g-ink-3)]">{channel_team_name(open) !== open.name ? <>{open.name} · </> : null}{belongs(open)}{open.enabled ? '' : ' · off — nothing is sent to it'}</p>
						<Channel_description key={open.id} channel={open} editable={!open.locked && can_edit_channel(data, open)} save={(description) => act('/v1/notification_channels/update', { id: open.id, description }, description ? 'Description saved.' : 'Description removed.')} />
						{open.owner.kind !== 'personal' && !open.system_key ? (
							<div className="text-[12.5px]" data-testid="channel-hug-status">
								{open.huggable?.ok === false
									? <p><span className="rounded bg-[var(--g-soft)] px-1.5 py-px text-[11px] font-semibold">Not huggable</span> <span className="text-[var(--g-ink-3)]">{open.huggable.reason ?? 'Has external destinations'} — Hugs can’t ask it.</span></p>
									: <p><span className="rounded bg-[var(--g-ok-soft)] px-1.5 py-px text-[11px] font-semibold text-[var(--g-ok)]">Huggable</span> <span className="text-[var(--g-ink-3)]">Hugs can ask it.</span></p>}
								{hug_use_labels(open.used_for_hugs).length ? <p className="mt-1 text-[var(--g-ink-3)]">Used for Hugs: {hug_use_labels(open.used_for_hugs).join(', ')}</p> : null}
							</div>
						) : null}
						<div>
							<span className={LABEL}>Sends to</span>
							{!open.locked && can_edit_channel(data, open) && open.owner.kind !== 'personal' ? (
								<Destinations_editor
									key={open.id} items={open.destinations} where={open.owner.kind === 'realm' ? open.owner.realm_slug ?? 'this realm' : scope.org?.display_name ?? 'this org'}
									picker={{
										org_id: open.owner.kind === 'realm' ? (scope.kind === 'realm' ? scope.realm.org_id : scope.org.id) : open.owner.org_id ?? '',
										realm_id: open.owner.kind === 'realm' ? open.owner.realm_id ?? undefined : undefined,
										where: open.owner.kind === 'realm' ? open.owner.realm_slug ?? 'this realm' : scope.org?.display_name ?? 'this org',
										self: open.name,
									}}
									hug={{ name: open.name, used_by: [...new Set((open.used_for_hugs ?? []).map((u) => u.team))] }}
									on_add={(ds) => change_destinations(open, { add_destinations: ds.map(draft_to_destination) }, ds.length === 1 ? `${DEST_NAME[ds[0]!.type]} destination added.` : `${ds.length} destinations added.`)}
									on_remove={(i) => open.destinations.length === 1
										? Promise.resolve('A channel needs at least one destination. Add another first, or delete the channel.')
										: change_destinations(open, { remove_destination: { index: i, type: open.destinations[i]!.type } }, `${DEST_NAME[open.destinations[i]!.type] ?? 'The'} destination removed.`)}
								/>
							) : (
								<ul className="flex flex-col gap-1.5">
									{open.destinations.map((d, i) => (
										<li key={i} className="flex items-center gap-2 rounded-md border border-[var(--g-line)] px-2.5 py-2 text-[12.5px]"><Dest_icons destinations={[d]} />{d.label}</li>
									))}
									{MEMBERS_KEYS.has(open.system_key ?? '') ? <li className="text-[11.5px] text-[var(--g-ink-3)]" data-testid="members-their-way">Each member, their way.</li> : null}
								</ul>
							)}
						</div>
						{msg ? <p role={msg.tone === 'bad' ? 'alert' : 'status'} className={`text-[12.5px] ${msg.tone === 'bad' ? 'text-[var(--g-bad)]' : 'text-[var(--g-ok)]'}`}>{msg.text}</p> : null}
						{open.locked ? (
							<p className="flex items-center gap-2 text-[12.5px] text-[var(--g-ink-3)]" data-testid="channel-locked"><Lock aria-hidden className="h-3.5 w-3.5" />{open.lock_reason ?? 'Built in — this channel can’t be changed or removed.'}</p>
						) : !can_edit_channel(data, open) ? (
							<p className="flex items-center gap-2 text-[12.5px] text-[var(--g-ink-3)]" data-testid="channel-view-only"><Lock aria-hidden className="h-3.5 w-3.5" />View only — ask an org admin to change this channel.</p>
						) : <div className="flex flex-wrap gap-2">
							<button type="button" onClick={() => void act('/v1/notification_channels/test', { id: open.id }, '')} className={PRIMARY}>Send test</button>
							{confirm_delete ? (
								<>
									<button type="button" onClick={async () => { if (await act('/v1/notification_channels/remove', { id: open.id }, 'Channel deleted.')) set_open_id(null); }} className="rounded-md bg-[var(--g-bad)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--g-on-color)]">Delete channel</button>
									<button type="button" onClick={() => set_confirm_delete(false)} className={ROW_ACTION_CLS}>Keep</button>
								</>
							) : (
								<button type="button" onClick={() => set_confirm_delete(true)} className={`${ROW_ACTION_CLS} text-[var(--g-bad)]`}>Delete…</button>
							)}
						</div>}
						{confirm_delete && open.rule_count > 0 ? <p className="text-[12px] text-[var(--g-warn-text)]">{open.rule_count} event{open.rule_count === 1 ? '' : 's'} go to this channel; they stop going here.</p> : null}
					</div>
				</Drawer>
			) : null}

			{creating ? <New_channel_drawer data={data} scope={scope} on_close={() => set_creating(false)} on_saved={async () => { set_creating(false); await reload(); }} /> : null}
		</div>
	);
}

/** The kinds of destination, in the "Add destination…" menu. */
const DEST_TYPES: Array<{ type: Dest_draft['type']; label: string; hint: string }> = [
	{ type: 'cliqhub', label: 'In-app', hint: 'In the CliqHub inbox' },
	{ type: 'email', label: 'Email', hint: 'To one or more addresses' },
	{ type: 'slack_channel', label: 'Slack channel', hint: 'Post in a channel of your Slack (CliqHub’s Slack app)' },
	{ type: 'slack_dm', label: 'Slack DMs', hint: 'Messages from CliqHub’s Slack app, to you' },
	{ type: 'webhook', label: 'Webhook', hint: 'Send to another tool' },
	{ type: 'channel_ref', label: 'Channels or people', hint: 'Pass it on to other channels, or to people their way' },
];
const DEST_NAME: Record<string, string> = { cliqhub: 'In-app', email: 'Email', slack_channel: 'Slack', slack_dm: 'Slack DMs', webhook: 'Webhook', http: 'HTTP', jira: 'Jira', channel_ref: 'Channel or person' };

/** How a destination not yet saved reads in the list. */
function draft_label(d: Dest_draft): string {
	if (d.type === 'cliqhub') return 'CliqHub inbox';
	if (d.type === 'channel_ref') return d.value.trim();
	if (d.type === 'slack_channel') return `#${d.name ?? d.value}`;
	if (d.type === 'slack_dm') return 'Slack DMs';
	if (d.type === 'email') return addresses(d.value) ?? '';
	try { return `${new URL(d.value.trim()).host}/…`; } catch { return d.value.trim(); }
}

/**
 * A channel's destinations: one row each with ✕ to remove it, and "Add destination…" — pick a type, fill
 * in only its fields, Add. "Channels or people" (with `picker`) searches the org's / realm's channels and
 * people and adds several at once. Used by New channel (nothing saved until Create) and a channel's details
 * (each add / remove is saved). `on_add` / `on_remove` return an error to show, or null.
 */
export function Destinations_editor({ items, where, on_add, on_remove, locked, picker, slack_dm_orgs, hug }: {
	items: Array<{ type: string; label: string }>;
	/** Who sees in-app messages, e.g. "prod-us" or "Acme". */
	where: string;
	on_add: (drafts: Dest_draft[]) => Promise<string | null>;
	on_remove: (index: number) => Promise<string | null>;
	/** A destination that can't be removed (shown with a lock and why), e.g. a personal channel's in-app. */
	locked?: (item: { type: string; label: string }) => string | null;
	/** Where to search for channels and people (an org's or realm's channel); without it they can't be added. */
	picker?: { org_id: string; realm_id?: string; where: string; self?: string };
	/** Your own channel: the orgs whose Slack is connected, where you can add your Slack DMs. */
	slack_dm_orgs?: Slack_org[];
	/**
	 * A shared channel (PLAN-gethugs-partner-notifications.md §R): one list, people and channels first, offered first and
	 * marked "(huggable)"; a warning before the first external destination (email, Slack channel, webhook) is added, since
	 * it makes the channel not huggable. `used_by`: the installed teams whose Hugs ask it.
	 */
	hug?: { name: string; used_by: string[] };
}) {
	const [type, set_type] = useState<Dest_draft['type'] | ''>('');
	// Channels and people this channel passes it on to (channel_ref), and where each is in the list.
	const refs = items.map((d, i) => ({ ...d, i })).filter((d) => d.type === 'channel_ref');
	const [value, set_value] = useState('');
	const [error, set_error] = useState<string | null>(null);
	const [busy, set_busy] = useState(false);
	const reset = () => { set_type(''); set_value(''); set_error(null); };

	async function add() {
		if (!type) return;
		if (type !== 'cliqhub' && type !== 'channel_ref' && !value.trim()) { set_error(type === 'email' ? 'Enter at least one address.' : 'Enter the URL.'); return; }
		if (type === 'cliqhub' && items.some((d) => d.type === 'cliqhub')) { set_error('This channel already goes to the CliqHub inbox.'); return; }
		set_busy(true);
		const err = await on_add([{ type, value }]);
		set_busy(false);
		if (err) set_error(err); else reset();
	}
	async function remove(i: number) {
		set_busy(true);
		const err = await on_remove(i);
		set_busy(false);
		set_error(err);
	}
	const keys = (e: React.KeyboardEvent) => { if (e.key === 'Enter') void add(); if (e.key === 'Escape') { e.stopPropagation(); reset(); } };
	// Huggable now, and about to get its first external destination: say what that does (always — used or not).
	const huggable_now = !items.some((d) => EXTERNAL_DESTINATION_TYPES.has(d.type));
	const external_warning = hug && type && EXTERNAL_DESTINATION_TYPES.has(type) && huggable_now
		? `Adding ${type === 'email' ? 'an email address' : type === 'webhook' ? 'a webhook' : 'a Slack channel'} makes ${hug.name || 'this channel'} not huggable: Hugs can’t ask it.${hug.used_by.length ? ` Used for Hugs by ${hug.used_by.join(', ')}.` : ''}`
		: null;
	// One list; on a shared channel, people and channels first (each keeps its place in `items` for removing).
	const indexed = items.map((d, i) => ({ ...d, i }));
	const rows = hug ? [...indexed.filter((d) => d.type === 'channel_ref'), ...indexed.filter((d) => d.type !== 'channel_ref')] : indexed;
	const row_of = (d: { type: string; label: string; i: number }) => (
		<li key={`${d.type}-${d.i}`} className="flex items-center gap-2.5 rounded-md border border-[var(--g-line)] py-1.5 pl-2.5 pr-1.5 text-[12.5px]">
			<Dest_icons destinations={[d]} />
			<span className="min-w-0 flex-1"><span className="block text-[11px] text-[var(--g-ink-3)]">{DEST_NAME[d.type] ?? d.type}</span><span className="block truncate">{d.type === 'channel_ref' ? channel_display_name(d.label, picker?.realm_id ? 'realm' : 'org') : d.label}</span></span>
			{locked?.(d)
				? <span title={locked(d)!} aria-label={locked(d)!} className="grid h-7 w-7 place-items-center text-[var(--g-ink-4)]"><Lock aria-hidden className="h-3.5 w-3.5" /></span>
				: <button type="button" disabled={busy} onClick={() => void remove(d.i)} aria-label={`Remove ${DEST_NAME[d.type] ?? d.type} destination`} className="grid h-7 w-7 place-items-center rounded-md text-[var(--g-ink-3)] hover:bg-[var(--g-bad-soft)] hover:text-[var(--g-bad)] disabled:opacity-50"><X className="h-3.5 w-3.5" /></button>}
		</li>
	);

	return (
		<div className="flex flex-col gap-2" data-testid="destinations">
			{items.length ? (
				<ul className="flex flex-col gap-1.5">{rows.map(row_of)}</ul>
			) : <p className="rounded-md border border-dashed border-[var(--g-line)] px-2.5 py-2 text-[12.5px] text-[var(--g-ink-3)]">No destinations yet. Add one below.</p>}
			<div className={`flex flex-col gap-2 rounded-md border p-2.5 ${type ? 'border-[var(--g-acc-line)] bg-[var(--g-acc-soft)]' : 'border-dashed border-[var(--g-line-strong)]'}`}>
				<select aria-label="Add destination" value={type} onChange={(e) => { set_type(e.target.value as Dest_draft['type'] | ''); set_value(''); set_error(null); }} className={INPUT}>
					<option value="">+ Add destination…</option>
					{/* Channels, people and Slack channels belong on shared channels (they need the org to search). */}
					{(() => {
						const offered = DEST_TYPES.filter((t) => (t.type === 'slack_dm' ? Boolean(slack_dm_orgs?.length) : (t.type !== 'channel_ref' && t.type !== 'slack_channel') || picker));
						const opt = (t: typeof offered[number]) => <option key={t.type} value={t.type}>{t.label}{hug && t.type === 'channel_ref' ? ' (huggable)' : ''} — {t.hint}</option>;
						if (!hug) return offered.map(opt);
						// A shared channel: people and channels on top, marked huggable.
						return [...offered.filter((t) => t.type === 'channel_ref'), ...offered.filter((t) => t.type !== 'channel_ref')].map(opt);
					})()}
				</select>
				{type === 'channel_ref' && picker ? (
					<Send_to_drawer
						title={`${picker.self ?? 'This channel'} passes it on to…`}
						sub={`Channels and people in ${picker.where}. Whatever reaches this channel reaches them too.`}
						org_id={picker.org_id} realm_id={picker.realm_id} key_by="name"
						current={refs.map((d) => ({ key: d.label, label: d.label }))}
						exclude={picker.self ? [picker.self] : []}
						note="A person gets it in-app and however they chose in their Settings. If a channel and a person share a name, both get it."
						on_close={reset}
						on_save={async (adds, removes) => {
							if (adds.length) {
								const err = await on_add(adds.map((t) => ({ type: 'channel_ref' as const, value: t.key })));
								if (err) return err;
							}
							// Remove from the end so the earlier places don't shift.
							const at = removes.map((r) => refs.find((d) => d.label === r.key)!.i).sort((a, b) => b - a);
							for (const i of at) {
								const err = await on_remove(i);
								if (err) return err;
							}
							reset();
							return null;
						}}
					/>
				) : null}
				{external_warning ? <p role="note" className="rounded-md border border-[var(--g-warn-line)] bg-[var(--g-warn-soft)] px-2.5 py-1.5 text-[12px]" data-testid="not-huggable-warning">{external_warning}</p> : null}
				{type === 'cliqhub' ? <p className="text-[12.5px] text-[var(--g-ink-3)]" data-testid="nc-in-app">Everyone in {where} sees these messages in their CliqHub inbox.</p> : null}
				{type === 'email' ? (
					<div className="grid gap-2" data-testid="nc-email" onKeyDown={keys}>
						<div><label className={LABEL} htmlFor="nc-to">To</label><input id="nc-to" autoFocus value={value} onChange={(e) => { set_value(e.target.value); set_error(null); }} placeholder="ops@example.com, oncall@example.com" className={INPUT} /></div>
						<p className="text-[11.5px] text-[var(--g-ink-3)]">Separate addresses with commas.</p>
					</div>
				) : null}
				{type === 'slack_dm' && slack_dm_orgs?.length ? (
					<Slack_dm_form
						orgs={slack_dm_orgs}
						on_add={async (org_id, user_id) => {
							const err = await on_add([{ type: 'slack_dm', value: org_id, ...(user_id ? { user_id } : {}) }]);
							if (!err) reset();
							return err;
						}}
					/>
				) : null}
				{type === 'slack_channel' && picker ? (
					<Slack_channel_picker
						org_id={picker.org_id}
						taken={items.filter((d) => d.type === 'slack_channel').map((d) => d.label)}
						on_pick={async (c) => {
							set_busy(true);
							const err = await on_add([{ type: 'slack_channel', value: c.id, name: c.name }]);
							set_busy(false);
							if (err) set_error(err); else reset();
						}}
					/>
				) : null}
				{type === 'webhook' ? (
					<div onKeyDown={keys}>
						<label className={LABEL} htmlFor="nc-url">URL</label>
						<input id="nc-url" autoFocus value={value} onChange={(e) => { set_value(e.target.value); set_error(null); }} placeholder="https://example.com/hook" className={`${INPUT} g-mono`} />
						<p className="mt-1.5 text-[11.5px] text-[var(--g-ink-3)]">Each message is sent to this address, for tools like PagerDuty.</p>
					</div>
				) : null}
				{type && type !== 'channel_ref' && type !== 'slack_channel' && type !== 'slack_dm' ? (
					<div className="flex gap-2">
						<button type="button" disabled={busy} onClick={() => void add()} className={PRIMARY}>{busy ? 'Adding…' : 'Add'}</button>
						<button type="button" onClick={reset} className={ROW_ACTION_CLS}>Cancel</button>
					</div>
				) : null}
			</div>
			{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error}</p> : null}
		</div>
	);
}

/**
 * New channel (side drawer): a name, then its destinations. It belongs to where it's made — this realm
 * in a realm's Notifications, this org in the org's.
 */
export function New_channel_drawer({ data, scope, on_close, on_saved }: {
	data: Notification_center_data; scope: Exclude<View_scope, { kind: 'all' }>;
	on_close: () => void; on_saved: (created: { id: string; name: string } | null) => Promise<void>;
}) {
	return (
		<Drawer title="New channel" label="New channel" on_close={on_close}>
			<New_channel_form data={data} scope={scope} on_cancel={on_close} on_saved={on_saved} />
		</Drawer>
	);
}

/**
 * The New channel form — a name, then its destinations — in its own drawer or inside "Send to…" (where the
 * channel, once made, is ticked).
 */
export function New_channel_form({ data, scope, on_cancel, on_saved }: {
	data: Notification_center_data; scope: Exclude<View_scope, { kind: 'all' }>;
	on_cancel: () => void; on_saved: (created: { id: string; name: string } | null) => Promise<void> | void;
}) {
	const post = use_post();
	const [name, set_name] = useState('');
	const [description, set_description] = useState('');
	const [drafts, set_drafts] = useState<Dest_draft[]>([]);
	const [busy, set_busy] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	const realm = scope.kind === 'realm' ? scope.realm : null;
	const org_id = scope.kind === 'org' ? scope.org.id : scope.realm.org_id;
	const allowed = realm ? can_edit_realm(data, realm.id) : can_edit_org_channels(data, org_id);
	const where = scope.kind === 'realm' ? scope.realm.slug : scope.org.display_name;
	const name_ok = CHANNEL_NAME.test(name.trim());
	const ready = allowed && name_ok && drafts.length > 0;

	async function save() {
		set_busy(true);
		set_error(null);
		const body: Record<string, unknown> = { name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), destinations: drafts.map(draft_to_destination), ...(realm ? { realm_id: realm.id } : { org_id }) };
		const res = await post('/v1/notification_channels/create', body);
		set_busy(false);
		if (!res.ok) { set_error(res.error); return; }
		const created = res.data as { id?: unknown; name?: unknown } | null;
		await on_saved(created && typeof created.id === 'string' ? { id: created.id, name: String(created.name ?? name.trim()) } : null);
	}

	return (
		<div className="flex flex-col gap-5" data-testid="new-channel-form">
			{!allowed ? <p className="text-[12.5px] text-[var(--g-ink-3)]">{realm ? 'Only this realm’s admins can add its channels.' : 'Only org owners and admins can add the org’s channels.'}</p> : null}
			<div>
				<label className={LABEL} htmlFor="nc-name">Name</label>
				<input id="nc-name" autoFocus value={name} onChange={(e) => set_name(e.target.value)} placeholder="prod-oncall" aria-invalid={Boolean(name.trim()) && !name_ok} aria-describedby="nc-name-rule" className={INPUT} />
				<p id="nc-name-rule" className={`mt-1.5 text-[12px] ${name.trim() && !name_ok ? 'text-[var(--g-bad)]' : 'text-[var(--g-ink-3)]'}`}>Letters, digits, - and _ only. Teams use this name in team.yml.</p>
				<p className="mt-1 text-[12px] text-[var(--g-ink-3)]" data-testid="nc-where">For the <b className="font-medium text-[var(--g-ink-2)]">{where}</b> {realm ? 'realm' : 'org'}.</p>
			</div>
			<div>
				<label className={LABEL} htmlFor="nc-new-description">Description <span className="font-normal normal-case">(optional)</span></label>
				<input id="nc-new-description" value={description} maxLength={200} onChange={(e) => set_description(e.target.value)} placeholder="What this channel is for" className={INPUT} />
			</div>
			<div>
				<span className={LABEL}>Destinations</span>
				<Destinations_editor
					items={drafts.map((d) => ({ type: d.type, label: draft_label(d) }))} where={where}
					picker={{ org_id, realm_id: realm?.id, where, self: name.trim() || undefined }}
					hug={{ name: name.trim(), used_by: [] }}
					on_add={async (ds) => { set_drafts((prev) => [...prev, ...ds.filter((d) => d.type !== 'channel_ref' || !prev.some((p) => p.type === 'channel_ref' && p.value.trim().toLowerCase() === d.value.trim().toLowerCase()))]); return null; }}
					on_remove={async (i) => { set_drafts((prev) => prev.filter((_, j) => j !== i)); return null; }}
				/>
			</div>
			{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error}</p> : null}
			<div className="flex items-center gap-2">
				<button type="button" disabled={!ready || busy} onClick={() => void save()} className={PRIMARY}>{busy ? 'Creating…' : 'Create channel'}</button>
				<button type="button" onClick={on_cancel} className={ROW_ACTION_CLS}>Cancel</button>
				{allowed && !ready ? <span className="text-[12px] text-[var(--g-ink-3)]">{!name.trim() ? 'Needs a name.' : !name_ok ? 'Use letters, digits, - and _ in the name.' : 'Needs a destination.'}</span> : null}
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ */

/**
 * `/notifications` — the old Events page. Notifications now live where they apply — Events and Channels,
 * a realm's under its Notifications, the org's under the org's Notifications. Old links (`?org=`,
 * `?realm=` id or slug) land on Events; with `?channel=`, on Channels.
 */
export function Component() {
	const overview = use_overview();
	const [params] = useSearchParams();
	const data = overview.data;
	if (!data) return overview.status === 'error' ? <Navigate to="/home" replace /> : null;
	const realm_param = params.get('realm');
	const org_param = params.get('org');
	const realms = data.orgs.flatMap((o) => o.realms);
	const realm = realm_param ? realms.find((r) => r.id === realm_param) ?? realms.find((r) => r.slug === realm_param && (!org_param || r.org_slug === org_param)) : undefined;
	const keep = params.get('channel') ? `&channel=${encodeURIComponent(params.get('channel')!)}` : '';
	const part = keep ? 'channels' : 'events';
	if (realm) return <Navigate to={`/o/${encodeURIComponent(realm.org_slug)}/realms/${encodeURIComponent(realm.slug)}/notifications/${part}${keep.replace(/^&/, '?')}`} replace />;
	const org = (org_param ? data.orgs.find((o) => o.slug === org_param || o.id === org_param) : undefined) ?? data.orgs.find((o) => o.role === 'owner' || o.role === 'admin') ?? data.orgs[0];
	if (!org) return <Navigate to="/home" replace />;
	return <Navigate to={`/orgs/${encodeURIComponent(org.id)}?tab=${part}${keep}`} replace />;
}
