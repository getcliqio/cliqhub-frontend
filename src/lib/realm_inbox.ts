/**
 * Realm inbox + run detail — types for the BFF composition routes
 * `POST /v1/realm_inbox/get` and `POST /v1/run_detail/get`, plus link helpers.
 */
import { realm_path } from '@/lib/realm_url';

export interface Control_realm {
	id: string;
	slug: string;
	name: string;
	org_slug: string | null;
}

export interface Section_status {
	status: 'ok' | 'error';
	error: string | null;
}

export interface Inbox_item {
	kind: 'input' | 'failed' | 'run';
	id: string;
	run_id: string | null;
	title: string;
	team: string | null;
	phase: string | null;
	state: string;
	at: number | null;
	error: string | null;
	/** Who initiated the run: `'hub'` or `'cli'`, null for older runs. */
	origin: string | null;
}

export interface Realm_inbox_data {
	realm: Control_realm;
	items: Inbox_item[];
	live: Inbox_item[];
	counts: { awaiting_input: number; failed_24h: number; running: number };
	sections: Record<'awaiting_input' | 'failed' | 'running', Section_status>;
	partial: boolean;
	/** With `summary: true`: the realm page summary. */
	summary?: Realm_summary;
}

/** `realm_inbox/get { summary: true }` — header details, teams, daemons and people of one realm. */
export interface Realm_summary {
	realm: { description: string | null; created_at: number | null; updated_at: number | null; created_by_username: string | null };
	/** One page of the realm's teams (most recently run first). */
	teams: { total: number; missing_agents: number; offset: number; limit: number; items: Array<{ scope: string | null; slug: string; label: string; version: string | null; latest_version: string | null; missing_agents: string[]; last_run_at: number | null; description: string | null }> } | null;
	daemons: { online: number; total: number; items: Array<{ id: string; name: string; status: string }>; truncated: boolean } | null;
	/** One page of the realm's people (admins, then operators, then members). */
	people: { total: number; offset: number; limit: number; by_role: Record<string, number>; items: Array<{ member_id: string; username: string | null; role: string; is_you: boolean }>; pending_invites: number | null } | null;
	/** Agents a team here uses that miss required keys here (Realm › Agents' attention); absent or null when unknown. */
	agents?: { not_ready: string[] } | null;
	you: { role: string | null; is_admin: boolean };
}

/** A realm's readiness: no daemon online beats missing agents. */
export type Realm_health = 'ready' | 'missing_agents' | 'no_daemon';
export function realm_health(online: number, teams_missing_agents: number): Realm_health {
	if (online === 0) return 'no_daemon';
	return teams_missing_agents > 0 ? 'missing_agents' : 'ready';
}
export const REALM_HEALTH_LABEL: Record<Realm_health, string> = {
	ready: 'Ready', missing_agents: 'Missing agent config', no_daemon: 'No daemon available',
};

export interface Run_detail_phase {
	phase: string;
	status: string;
	sequence: number | null;
	started_at: number | null;
	completed_at: number | null;
	error: string | null;
	agent: string | null;
	/** Times the phase ran in all (earlier attempts + current); absent from an older BFF. */
	attempts?: number;
	/** Earlier attempts (gate route-backs and resumes), oldest first. */
	previous_attempts?: Run_phase_attempt[];
}

/** One earlier attempt of a phase. */
export interface Run_phase_attempt {
	attempt: number | null;
	status: string;
	started_at: number | null;
	completed_at: number | null;
	error: string | null;
}

/** How one attempt of the run ended (`running` while it is still going). */
export type Run_attempt_state = 'completed' | 'failed' | 'crashed' | 'cancelled' | 'running' | 'unknown';

/** One attempt of the run — a resume reuses the run id and starts a new attempt. */
export interface Run_attempt {
	n: number;
	started_at: number | null;
	/** The phase a resume started from; null for the first attempt (or when not recorded). */
	from_phase: string | null;
	ended_at: number | null;
	state: Run_attempt_state;
	failed_phase: string | null;
	error: string | null;
	/** Who asked for this resume (attempts after the first), when Core recorded it. */
	resumed_by?: { username: string | null; display_name: string | null } | null;
}

/** The run (and phase) that spawned a sub-team run. */
export interface Run_parent {
	run_id: string;
	run_name: string | null;
	phase: string | null;
	state: string | null;
	realm_slug: string | null;
	org_slug: string | null;
}

/** A sub-team run one of this run's team phases spawned. */
export interface Run_child {
	run_id: string;
	run_name: string | null;
	team_label: string | null;
	parent_phase: string | null;
	state: string;
	started_at: number | null;
	completed_at: number | null;
	realm_slug: string | null;
	org_slug: string | null;
}

export interface Pending_control {
	tx_id: string;
	endpoint: string;
	enqueued_at: number;
	attempts: number;
	max_attempts: number;
	delivered_at: number | null;
	last_error: string | null;
	ack_status: string | null;
}

export interface Force_terminate_status {
	already_terminated: boolean;
	terminated_at: number | null;
	terminated_by_user_id: string | null;
	terminated_reason: string | null;
	eligible: boolean;
	trigger: string | null;
	blocker: string | null;
}

export interface Run_row {
	run_id: string;
	run_name?: string | null;
	state: string;
	realm_id?: string | null;
	team_id?: string | null;
	team_label?: string | null;
	workspace_id?: string | null;
	workspace_name?: string | null;
	daemon_id?: string | null;
	external_id?: string | null;
	context_labels?: Record<string, string> | null;
	current_phase?: string | null;
	started_at?: number | null;
	completed_at?: number | null;
	last_updated_at?: number | null;
	error?: string | null;
	inputs?: string | Record<string, unknown> | null;
	pending_control?: Pending_control | null;
	force_terminate?: Force_terminate_status | null;
	state_lost_at?: number | null;
	/** Who initiated this run: `'cli'` or `'hub'`, or null for pre-refactor runs. */
	origin?: string | null;
	/** The person who started it (Core API 8+; absent from older Cores). */
	started_by?: { id: string; username: string | null; display_name: string | null } | null;
	/** The schedule that started it (PLAN-scheduled-runs.md); its runs start as the schedule's owner (`started_by`). */
	schedule?: { id: string; name: string | null } | null;
	/** Each time a gate sent a phase back, oldest first (Core API 7+). */
	route_backs?: Run_route_back[] | null;
	/** Team version at the time of the run. */
	team_version?: string | null;
}

/**
 * Something a run's phase produced: a stored file (download with
 * `artifacts/get_by_id` for a fresh link) or a run record (text — its
 * preview here, the whole text from `artifacts/get_by_id`).
 */
export interface Run_artifact {
	artifact_id: string;
	source?: 'file' | 'record';
	/** 'file', or the record kind: output, chat_transcript, review, design, handoff, … */
	kind?: string;
	content_preview?: string | null;
	phase: string;
	name: string;
	description: string | null;
	mime_type: string;
	size_bytes: number;
	created_at: number | null;
}

/** How a phase's output is shown (read by the BFF from the stored `{ text, data }`). */
export interface Phase_output_view {
	kind: 'commands' | 'tool' | 'agent' | 'verdict' | 'sub_team' | 'text';
	/** One line for the collapsed phase row. */
	summary: string;
	body_markdown: string | null;
	/** The agent's "I'll …" narration before its answer. */
	steps: string[];
	verdict: { outcome: string; reason: string | null } | null;
	commands: { total: number; failed: number; items: Array<{ label: string; command: string; pass: boolean; exit_code: number | null; duration_ms: number | null }> } | null;
	sources: Array<{ name: string; detail: string | null; url: string | null }>;
	sub_run: { run_id: string; team_ref: string | null; phases: Array<{ phase: string; ok: boolean | null; summary: string }> } | null;
}

/** A phase's recorded output: the view, plus the stored text exactly as kept. */
export interface Run_phase_output {
	artifact_id: string;
	phase: string;
	created_at: number | null;
	view: Phase_output_view;
	/** The stored output, unmodified — the Raw view. */
	raw: string;
	/** False when only the start could be read. */
	complete: boolean;
}

/** One Hug of a run, as a round of its phase. */
export interface Run_hug_round {
	id: string;
	title: string;
	phase: string | null;
	/** From 1. */
	round: number;
	status: string;
	outcome: string | null;
	created_at: number | null;
	closed_at: number | null;
	/** People its channels led to who weren't asked — not members of the realm (a warning). */
	not_asked?: Array<{ name: string; via: string }>;
}

export interface Run_detail_data {
	run: Run_row;
	phases: Run_detail_phase[];
	realm: Control_realm | null;
	/** This run's open Hugs. */
	hugs: Array<{ id: string; title: string; phase: string | null; created_at: number | null; expires_at: number | null; responded: boolean }>;
	/** Every Hug of the run, oldest first: the rounds of each phase that asked people (a gate sent back asks again). */
	hug_rounds?: Run_hug_round[];
	/** Files the run stored and its run records (`artifacts/get`, composed by the BFF). */
	artifacts: Run_artifact[];
	/** Each phase output, oldest first (absent from an older BFF). */
	phase_outputs?: Run_phase_output[];
	/** Each phase as the run's team version defines it (absent from an older BFF; empty when unreadable). */
	phase_defs?: Run_phase_def[];
	/** The run's attempts, oldest first; null when its events couldn't be read (absent from an older BFF). */
	attempts?: Run_attempt[] | null;
	/** `events`: from the run's lifecycle events; `phases`: reconstructed from phase history. */
	attempts_source?: 'events' | 'phases' | null;
	/** Why a failed / crashed / cancelled run stopped (absent from an older BFF). */
	failure?: Run_failure | null;
	/** The runs above a sub-team run, outermost first (the last is `parent`); absent from an older BFF. */
	ancestors?: Run_parent[];
	/** Set when this run is a sub-team run. */
	parent?: Run_parent | null;
	/** Sub-team runs this run's team phases spawned, oldest first. */
	children?: Run_child[];
	sections: Record<'phases' | 'labels' | 'realm' | 'hugs' | 'artifacts', Section_status> & Partial<Record<'events' | 'parent' | 'children', Section_status>>;
	partial: boolean;
}

export function run_href(org_slug: string, realm_slug: string, run_id: string): string {
	return `${realm_path(org_slug, realm_slug)}/runs/${encodeURIComponent(run_id)}`;
}

export function inbox_item_href(item: Inbox_item, org_slug: string, realm_slug: string): string {
	return run_href(org_slug, realm_slug, item.run_id ?? item.id);
}

export function is_live_state(state: string | null | undefined): boolean {
	return state === 'running' || state === 'awaiting_input';
}

/** Human duration: 45s, 3m 12s, 2h 4m. */
export function format_duration(ms: number | null | undefined): string {
	if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
	const s = Math.floor(ms / 1000);
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${s % 60}s`;
	const h = Math.floor(m / 60);
	return `${h}h ${m % 60}m`;
}

/** Why a run stopped, in words a person can act on. */
export type Run_failure_reason =
	| 'review_timed_out' | 'review_rejected' | 'review_escalated' | 'gate_exhausted'
	| 'permission' | 'agent_crashed' | 'agent_error' | 'timed_out' | 'missing_setup'
	| 'cancelled' | 'daemon_crashed' | 'unknown';

/** One hop from the run down to where it failed; the last hop's `phase` failed. */
export interface Run_failure_step { run_id: string; run_name: string | null; team: string | null; phase: string | null }

/** Who answered a failed review's Hug and how (APPROVE, REJECT, ROUTE:<target>; null = no decision). */
export interface Run_failure_reviewer { name: string; action: string | null; responded_at: string | null; comment: string | null }

export interface Run_failure {
	reason: Run_failure_reason;
	summary: string;
	detail: string | null;
	hint: string | null;
	chain: Run_failure_step[];
	resume_from: string | null;
	review: { hug_id: string; status: string | null; policy: 'any' | 'all' | null; reviewers: Run_failure_reviewer[]; route_targets: string[] } | null;
}

/** One phase as the run's team version defines it (team.yml, read as written; `run_detail/get` `phase_defs`). */
export interface Run_phase_def {
	name: string;
	/** standard | gate | team. */
	type: string;
	agent: string | null;
	/** The team's own words for what it does; null when it has none. */
	description: string | null;
	depends_on: string[];
	route_targets: string[];
	max_iterations: number | null;
	commands: string[];
	/** The hug it asks with (`approval` for a review gate); null otherwise. */
	hug: string | null;
	team: string | null;
}

/** One time a gate sent a phase back for rework (`runs/get_by_id` `route_backs`, Core API 7+). */
export interface Run_route_back {
	at: number;
	/** The phase sent back (qualified inside sub-teams: `parent.child`). */
	phase: string | null;
	routed_by: string;
	/** The gate's reason, verbatim. */
	reason: string | null;
	iteration: number | null;
	max_iterations: number | null;
}
