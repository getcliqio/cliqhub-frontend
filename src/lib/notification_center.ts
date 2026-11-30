/**
 * Notification center — types for `POST /v1/notification_center/get|check`
 * (BFF composition) plus pure helpers shared by the page and its tests.
 */
/** Where a rule applies: org-wide, or one realm (a realm's rules replace the org's there). */
export type Notif_scope_kind = 'org' | 'realm';

export interface Notif_scope {
	kind: Notif_scope_kind;
	org_id: string;
	org_slug: string;
	realm_id: string | null;
	realm_slug: string | null;
}

export interface Notif_channel {
	id: string;
	name: string;
	/** `user_id`: whose personal channel it is (`kind: 'personal'`), else null. */
	owner: { kind: 'org' | 'realm' | 'personal'; org_id: string; org_slug: string; realm_id: string | null; realm_slug: string | null; user_id?: string | null };
	destinations: Array<{ type: string; label: string }>;
	enabled: boolean;
	rule_count: number;
	/** Seeded built-in channel (e.g. `org.email`); null for channels people created. */
	system_key: string | null;
	/** Built in: it can't be changed or removed. */
	locked: boolean;
	/** Why the channel is locked; null when it isn't. */
	lock_reason: string | null;
	/** What the channel is for, in a line (optional). */
	description?: string | null;
	/** Whether a Hug can ask it: no external destinations (PLAN-gethugs-partner-notifications.md §R); and why not. */
	huggable?: { ok: boolean; reason: string | null };
	/** The installed teams whose Hugs ask it. */
	used_for_hugs?: Array<{ realm: string; team: string; phase: string }>;
}

/**
 * The name a team uses to refer to a channel (in team.yml, e.g. `hug: { channels: [...] }`): the built-in channels by
 * their key — `all-realm-members` (a realm's own), `current-realm-members` (the org's, dynamic: the realm the run or the
 * event is in), `all-org-members` (Core accepts these: services/gethugs_audience.ts) — and every other channel by its
 * own name.
 */
const BUILTIN_TEAM_NAMES: Readonly<Record<string, string>> = {
	'realm.members': 'all-realm-members',
	'org.realm_members': 'current-realm-members',
	'org.in_app': 'all-org-members',
};
export function channel_team_name(c: { name: string; system_key?: string | null }): string {
	return (c.system_key && BUILTIN_TEAM_NAMES[c.system_key]) || c.name;
}

/**
 * A channel's name as shown wherever channels are listed (event chips, pickers, a channel's destinations): the name a
 * team uses. Built-ins are stored under their labels ("All realm members"), which rules and channel references match
 * on, so only what's shown changes — never the stored name or what's saved.
 */
const BUILTIN_LABEL_NAMES: Readonly<Record<string, string>> = {
	'all org members': 'all-org-members',
};
/** `level`: whose channel it is — "All realm members" is the realm's `all-realm-members`, or the org's dynamic `current-realm-members`. */
export function channel_display_name(name: string, level?: 'org' | 'realm' | string | null): string {
	const key = name.trim().toLowerCase();
	if (key === 'all realm members') return level === 'org' ? 'current-realm-members' : 'all-realm-members';
	return BUILTIN_LABEL_NAMES[key] ?? name;
}

/** What each built-in channel means, in the channels table. */
const BUILTIN_DESCRIPTIONS: Readonly<Record<string, string>> = {
	'realm.members': 'Everyone in this realm, each their own way.',
	'org.realm_members': 'Dynamic: everyone in the realm it’s used in — the run’s realm for a Hug, the event’s realm for a rule.',
	'org.in_app': 'Everyone in the org, each their own way.',
};
export function channel_description(c: { description?: string | null; system_key?: string | null; lock_reason?: string | null; locked?: boolean }): string | null {
	return c.description ?? (c.system_key ? BUILTIN_DESCRIPTIONS[c.system_key] ?? null : null) ?? (c.locked ? c.lock_reason ?? null : null);
}

/** Destinations outside CliqHub's people and channels: a channel with any can't be asked by a Hug (PLAN §R). */
export const EXTERNAL_DESTINATION_TYPES: ReadonlySet<string> = new Set(['email', 'slack_channel', 'webhook', 'http', 'jira']);

/** "@acme/kyc · review (prod)" for each Hug use, once each. */
export function hug_use_labels(uses: Notif_channel['used_for_hugs']): string[] {
	return [...new Set((uses ?? []).map((u) => `${u.team} · ${u.phase} (${u.realm})`))];
}

export interface Notif_rule {
	id: string;
	event: string;
	scope: Notif_scope;
	channel_id: string;
	channel_name: string | null;
	priority: number;
	replaces: string[];
	/** Seeded default rule (e.g. `invite.sent.invitee`); null for rules people created. */
	system_key: string | null;
	/** Built in: it always fires and can't be changed or removed. */
	locked: boolean;
	lock_reason: string | null;
	/** Switched on. A rule sends only when it and its channel are on. */
	enabled: boolean;
}

/** One rule behind a realm event row. */
export interface Notif_event_rule {
	rule_id: string;
	selector: string;
	tier: Notif_scope_kind;
	channel_id: string;
	channel_name: string | null;
	channel_enabled: boolean;
	enabled: boolean;
	locked: boolean;
	lock_reason: string | null;
	/** A rule to a person — they get it their way. */
	person?: boolean;
	/** An org rule in a realm view: the realm switched it off for itself, and the override to undo that. */
	off_here?: boolean;
	override_rule_id?: string | null;
}

/**
 * How an event stands in a realm: `default` the org's rule · `paused` the org switched it off ·
 * `replaced` this realm's rules (the org covers it too) · `realm_only` this realm's, the org doesn't
 * cover it · `off` this realm's rules for it are all switched off.
 */
export type Notif_event_status = 'default' | 'paused' | 'both' | 'realm_only' | 'off';

export interface Notif_realm_event {
	event: string;
	status: Notif_event_status;
	/** The org's rule is locked: the realm can't replace or turn it off. */
	locked: boolean;
	/** A broader realm selector replacing it (e.g. `run.*`), else null. */
	via: string | null;
	org: Notif_event_rule[];
	realm: Notif_event_rule[];
}

/** One event on the Events page: every event, whether or not a channel gets it. */
export interface Notif_event_row {
	event: string;
	/** Some rule that reaches it is on, and its channel is on. */
	sent: boolean;
	/** CliqHub fixes it (a locked rule, e.g. Unknown channel → All realm members). */
	fixed: boolean;
	/** A built-in rule reaches it. */
	built_in: boolean;
	/** The org's rules that reach it (exact, or a wildcard such as `run.*`). */
	org: Notif_event_rule[];
	/** In a realm, the realm's own rules that reach it. */
	realm: Notif_event_rule[];
}

/** Events of one family (`run`, `phase`, …), in catalog order. */
export interface Notif_event_group {
	family: string;
	/** Rules for the whole family (`run.*`): the org's, and in a realm view the realm's own. */
	family_rules?: { org: Notif_event_rule[]; realm: Notif_event_rule[] };
	events: Notif_event_row[];
}

export interface Notification_center_data {
	/** `can_edit`: org-wide rules (owners and site admins); `can_edit_channels`: org channels. */
	orgs: Array<{ id: string; slug: string; display_name: string; role: string; status: 'ok' | 'error'; error: string | null; can_edit: boolean; can_edit_channels: boolean }>;
	/** `can_edit`: realm rules and realm channels. */
	realms: Array<{ id: string; slug: string; name: string; org_id: string; org_slug: string; status: 'ok' | 'error'; error: string | null; can_edit: boolean }>;
	channels: Notif_channel[];
	rules: Notif_rule[];
	event_types: string[];
	/** With `realm_id`: each event as it stands in that realm; else null. */
	realm_events?: Notif_realm_event[] | null;
	/** With one org or one realm in view: every event, grouped, with the channels that get it; else null. */
	events?: Notif_event_group[] | null;
	/** Which realms this response covers (their rules + channels). */
	realm_page: { offset: number; limit: number; total: number; q: string | null; status: 'ok' | 'error'; error: string | null };
	partial: boolean;
}

export interface Notif_check_hit {
	rule_id: string;
	selector: string;
	tier: Notif_scope_kind;
	channel_id: string;
	channel_name: string | null;
}

export interface Notification_check_data {
	realm: { id: string; slug: string; name: string; org_id: string; org_slug: string };
	rows: Array<{ event: string; winners: Notif_check_hit[]; replaced: Notif_check_hit[] }>;
	partial: boolean;
}

const LABELS: Record<string, string> = {
	'run.started': 'Run started', 'run.resume_requested': 'Resume requested', 'run.resumed': 'Run resumed', 'run.completed': 'Run completed', 'run.failed': 'Run failed',
	'run.crashed': 'Run crashed', 'run.cancelled': 'Run cancelled',
	'phase.started': 'Phase started', 'phase.completed': 'Phase completed', 'phase.failed': 'Phase failed', 'phase.skipped': 'Phase skipped',
	'phase.escalated': 'Gate escalated', 'phase.resumed': 'Phase resumed',
	'phase.timed_out': 'Phase timed out', 'phase.idle': 'Phase idle',
	'team.published': 'Team published', 'team.visibility_changed': 'Team visibility changed',
	'daemon.enrolled': 'Daemon enrolled', 'daemon.removed': 'Daemon removed', 'daemon.online': 'Daemon online', 'daemon.offline': 'Daemon offline',
	'daemon.outbox.dead': 'Daemon outbox stuck', 'daemon.outbox.recovered': 'Daemon outbox recovered',
	'realm.created': 'Realm created', 'realm.deleted': 'Realm deleted', 'realm.member_added': 'Member added', 'realm.member_removed': 'Member removed',
	'realm.member_role_changed': 'Member role changed', 'realm.token_created': 'Token created', 'realm.token_revoked': 'Token revoked',
	'realm.key_rotated': 'Key rotated', 'auth.api_key_created': 'API key created', 'auth.api_key_revoked': 'API key revoked',
	'notification.test': 'Test notification', 'notification.failed': 'Notification failed',
	'notification.unknown_channel': 'Unknown channel', 'notification.no_access': 'Not sent: no access',
	'invite.org.sent': 'Invite sent', 'invite.realm.sent': 'Realm invite sent', 'invite.owner.sent': 'Owner invite sent',
	'invite.org.reminder': 'Invite reminder', 'invite.realm.reminder': 'Realm invite reminder', 'invite.owner.reminder': 'Owner invite reminder',
	'invite.org.accepted': 'Invite accepted', 'invite.realm.accepted': 'Realm invite accepted', 'invite.owner.accepted': 'Owner invite accepted',
	'invite.org.declined': 'Invite declined', 'invite.realm.declined': 'Realm invite declined', 'invite.owner.declined': 'Owner invite declined',
	'invite.org.expired': 'Invite expired', 'invite.realm.expired': 'Realm invite expired', 'invite.owner.expired': 'Owner invite expired',
	'invite.org.revoked': 'Invite revoked', 'invite.realm.revoked': 'Realm invite revoked', 'invite.owner.revoked': 'Owner invite revoked',
	'org.abandoned': 'Org abandoned',
	'hug.asked': 'Hug asked', 'hug.reminded': 'Hug reminder', 'hug.answered': 'Hug answered', 'hug.closed': 'Hug closed',
	'hug.expired': 'Hug expired', 'hug.cancelled': 'Hug cancelled',
	'user.setup.sent': 'Set-password email sent', 'user.password_reset.sent': 'Password reset sent', 'user.password.changed': 'Password changed',
	'*': 'Every event',
};

const FAMILY: Record<string, string> = {
	run: 'Runs', phase: 'Phases', team: 'Teams', daemon: 'Daemons', realm: 'Realm', auth: 'Access', notification: 'Notifications', custom: 'Custom events',
	invite: 'Invites', org: 'Org', user: 'Accounts',
};

export function event_label(selector: string): string {
	if (LABELS[selector]) return LABELS[selector];
	if (selector.endsWith('.*')) {
		const fam = selector.slice(0, -2);
		return `Any ${(FAMILY[fam] ?? fam).toLowerCase().replace(/s$/, '')} event`;
	}
	if (selector.startsWith('custom.')) return `Custom: ${selector.slice(7)}`;
	return selector;
}

export function event_family(selector: string): string {
	if (selector === '*') return 'Everything';
	return FAMILY[selector.split('.')[0]] ?? 'Other';
}

/** Event picker options grouped by family, each family offering its wildcard first. */
export function event_options(types: string[], rules: Notif_rule[]): Array<{ family: string; options: string[] }> {
	const all = new Set([...types, ...rules.map((r) => r.event).filter((e) => e !== '*')]);
	const by: Map<string, string[]> = new Map();
	for (const t of [...all].sort()) {
		const fam = t.split('.')[0];
		if (t.endsWith('.*')) continue;
		const list = by.get(fam) ?? [`${fam}.*`];
		list.push(t);
		by.set(fam, list);
	}
	return [{ family: 'Everything', options: ['*'] }, ...[...by.entries()].map(([fam, options]) => ({ family: FAMILY[fam] ?? fam, options }))];
}

/** Same overlap rule the BFF uses: do two selectors share at least one event? */
export function selectors_overlap(a: string, b: string): boolean {
	if (a === b || a === '*' || b === '*') return true;
	const fam = (s: string) => (s.endsWith('.*') ? s.slice(0, -1) : null);
	const fa = fam(a);
	const fb = fam(b);
	if (fa && fb) return fa === fb;
	if (fa) return b.startsWith(fa);
	if (fb) return a.startsWith(fb);
	return false;
}

const RANK: Record<Notif_scope_kind, number> = { org: 1, realm: 2 };

/** What a new rule would replace, and what would still take precedence over it. */
export function rule_effect(draft: { event: string; scope: Notif_scope }, rules: Notif_rule[]) {
	const same_ctx = (r: Notif_rule) => r.scope.org_id === draft.scope.org_id
		&& (r.scope.kind === 'org' || draft.scope.kind === 'org' || r.scope.realm_id === draft.scope.realm_id);
	const overlapping = rules.filter((r) => same_ctx(r) && selectors_overlap(r.event, draft.event));
	return {
		replaces: overlapping.filter((r) => RANK[r.scope.kind] < RANK[draft.scope.kind]),
		overridden_by: overlapping.filter((r) => RANK[r.scope.kind] > RANK[draft.scope.kind]),
		alongside: overlapping.filter((r) => RANK[r.scope.kind] === RANK[draft.scope.kind]),
	};
}

export function scope_text(s: Notif_scope): string {
	return s.kind === 'org' ? s.org_slug : s.realm_slug ?? '';
}

/** Can the viewer add or change org-wide rules? */
export function can_edit_org(data: Notification_center_data, org_id: string): boolean {
	return data.orgs.find((o) => o.id === org_id)?.can_edit === true;
}

/** Can the viewer add or change org channels? */
export function can_edit_org_channels(data: Notification_center_data, org_id: string): boolean {
	return data.orgs.find((o) => o.id === org_id)?.can_edit_channels === true;
}

/**
 * Can the viewer add or change this realm's rules and its channels? A realm outside the current realm page (picked by search) is
 * left to Core to decide.
 */
export function can_edit_realm(data: Notification_center_data, realm_id: string | null): boolean {
	if (!realm_id) return false;
	return data.realms.find((r) => r.id === realm_id)?.can_edit !== false;
}

/** Can the viewer change or remove this rule? Never for a built-in (locked) rule. */
export function can_edit_rule(data: Notification_center_data, r: Notif_rule): boolean {
	if (r.locked) return false;
	return r.scope.kind === 'org' ? can_edit_org(data, r.scope.org_id) : can_edit_realm(data, r.scope.realm_id);
}

/** Can the viewer change or remove this channel? Never for a built-in (locked) channel. */
export function can_edit_channel(data: Notification_center_data, c: Notif_channel): boolean {
	if (c.locked) return false;
	if (c.owner.kind === 'personal') return true;
	return c.owner.kind === 'org' ? can_edit_org_channels(data, c.owner.org_id) : can_edit_realm(data, c.owner.realm_id);
}

/** Orgs where the viewer can't change any rule (org-wide or in a realm) — shown as view-only. */
export function view_only_orgs(data: Notification_center_data): Array<{ id: string; display_name: string; role: string }> {
	return data.orgs.filter((o) => o.status === 'ok' && !can_edit_org(data, o.id)
		&& !data.realms.some((r) => r.org_id === o.id && can_edit_realm(data, r.id)));
}
