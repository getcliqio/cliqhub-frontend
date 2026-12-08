/**
 * Realm › Schedules (PLAN-scheduled-runs.md): the realm's scheduled runs. A row is name, when, next run, on/off and
 * Run now; clicking it opens the schedule's drawer (owner, last result, history, upcoming times, Run now, Edit,
 * Take over, Delete). "+ Schedule" sits above the table. New and Edit open the run dialog in schedule mode (the
 * team's inputs plus a "when"). Reads Core's `schedules/get` (BFF pass-through); the drawer reads
 * `schedules/get_by_id`. Who may change a schedule (its owner, or a realm admin) is Core's check; errors say so.
 */
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Play, Plus, RefreshCw, X } from 'lucide-react';
import { useAuth, useAuthFetch } from '@/lib/auth_context';
import { use_overview, relative_time } from '@/lib/overview';
import { api_message, use_bff_read } from '@/lib/use_bff_read';
import { realm_path } from '@/lib/realm_url';
import { use_access } from '@/lib/access';
import type { Realm_teams_data } from '@/lib/realm_teams';
import { RESULT, describe_when, format_in_tz, type Schedule, type Schedule_detail } from '@/lib/schedules';
import { Graphite_shell } from '@/components/graphite/graphite_shell';
import { Realm_nav } from '@/components/graphite/realm_nav';
import { ROW_ACTION_CLS } from '@/components/graphite/g_kinds';
import { Run_in_realm_dialog } from '@/components/run_in_realm_dialog';

const PRIMARY = 'inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--g-acc)] px-3 text-[12.5px] font-semibold text-[var(--g-on-acc)] hover:bg-[var(--g-acc-hover)] disabled:opacity-50';
const INPUT = 'h-8 rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2.5 text-[12.5px] text-[var(--g-ink)] outline-none focus:border-[var(--g-acc-line)]';
const LABEL = 'text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--g-ink-3)]';

type Msg = { tone: 'ok' | 'bad'; text: string } | null;

const person = (p: Schedule['owner']) => p?.display_name || p?.username || 'someone no longer here';
const team_label = (s: Schedule) => (s.team ? `@${s.team.scope ?? '?'}/${s.team.name}` : 'a team no longer published');

function Msg_line({ msg }: { msg: Msg }) {
	return msg ? <p role={msg.tone === 'bad' ? 'alert' : 'status'} className={`text-[12.5px] ${msg.tone === 'bad' ? 'text-[var(--g-bad)]' : 'text-[var(--g-ok)]'}`}>{msg.text}</p> : null;
}

function Next_run({ s }: { s: Schedule }) {
	if (!s.enabled) return <>—</>;
	if (s.waiting_since) return <span className="text-[var(--g-warn-text)]">waiting for a daemon</span>;
	return <>{s.next_run_at ? format_in_tz(s.next_run_at, s.timezone) : '—'}</>;
}

export function Component() {
	const { org = '', slug = '' } = useParams();
	const { user } = useAuth();
	const auth_fetch = useAuthFetch();
	const overview = use_overview();
	const access = use_access(overview.data);
	const sidebar_realm = overview.data?.orgs.flatMap((o) => o.realms).find((r) => r.slug === slug && r.org_slug === org) ?? null;
	const realm_id = sidebar_realm?.id ?? null;
	const base = realm_path(org, slug);
	const can_run = access.realm(realm_id, 'operate', 'teams.run');
	const is_admin = access.realm(realm_id, 'admin').ok;

	const read = use_bff_read<{ items: Schedule[] }>('/v1/schedules/get', realm_id ? { realm_id } : null, { refresh_ms: 30_000, fallback_error: 'Could not load schedules.' });
	const items = read.data?.items ?? [];
	const [msg, set_msg] = useState<Msg>(null);
	const [editing, set_editing] = useState<Schedule | null>(null);
	const [creating, set_creating] = useState<{ scope: string; slug: string } | null>(null);
	const [picking, set_picking] = useState(false);
	const [search, set_search] = useSearchParams();
	// "Schedule" on the realm's Teams list links here with ?new=<scope>/<slug>: open the schedule dialog for that team.
	const new_team = search.get('new');
	useEffect(() => {
		if (!new_team) return;
		const [scope, ...rest] = new_team.split('/');
		if (scope && rest.length) set_creating({ scope, slug: rest.join('/') });
		set_search((p) => { p.delete('new'); return p; }, { replace: true });
	}, [new_team, set_search]);
	const [open_id, set_open_id] = useState<string | null>(null);
	const open = items.find((s) => s.schedule_id === open_id) ?? null;
	const [detail, set_detail] = useState<Schedule_detail | 'loading' | null>(null);

	async function load_detail(id: string) {
		set_detail('loading');
		try {
			const res = await auth_fetch('/v1/schedules/get_by_id', { method: 'POST', body: JSON.stringify({ schedule_id: id }) });
			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.ok) throw new Error(api_message(payload, 'Could not load its history.'));
			set_detail(payload.data as Schedule_detail);
		} catch (e) {
			set_detail(null);
			set_msg({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not load its history.' });
		}
	}
	useEffect(() => { if (open_id) void load_detail(open_id); else set_detail(null); }, [open_id]); // eslint-disable-line react-hooks/exhaustive-deps

	async function post(path: string, body: Record<string, unknown>, ok_text: string | ((d: Record<string, unknown>) => string)): Promise<boolean> {
		set_msg(null);
		try {
			const res = await auth_fetch(path, { method: 'POST', body: JSON.stringify(body) });
			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.ok) { set_msg({ tone: 'bad', text: api_message(payload, 'Request failed.') }); return false; }
			set_msg({ tone: 'ok', text: typeof ok_text === 'string' ? ok_text : ok_text(payload.data ?? {}) });
			await read.reload();
			if (open_id && path !== '/v1/schedules/delete') void load_detail(open_id);
			return true;
		} catch {
			set_msg({ tone: 'bad', text: 'Network error — check your connection.' });
			return false;
		}
	}
	const run_now = (s: Schedule) => post('/v1/schedules/run_now', { schedule_id: s.schedule_id }, (d) => (d.result === 'started' ? `${s.name}: a run started.` : `${s.name}: ${String(d.result)}${d.reason ? ` — ${String(d.reason)}` : ''}.`));
	const toggle = (s: Schedule) => post('/v1/schedules/update', { schedule_id: s.schedule_id, enabled: !s.enabled }, `${s.name} ${s.enabled ? 'switched off' : 'switched on'}.`);
	const take_over = (s: Schedule) => post('/v1/schedules/update', { schedule_id: s.schedule_id, take_over: true }, `${s.name} is yours now; its runs start as you.`);
	const remove = async (s: Schedule) => { if (await post('/v1/schedules/delete', { schedule_id: s.schedule_id }, `${s.name} deleted.`)) set_open_id(null); };

	const dialog_realm = sidebar_realm ? { id: sidebar_realm.id, slug: sidebar_realm.slug, name: sidebar_realm.name, org_id: sidebar_realm.org_id } : null;

	return (
		<Graphite_shell
			data={overview.data}
			current_realm_id={realm_id}
			title="Schedules"
			actions={
				<button type="button" onClick={() => void read.reload()} aria-label="Refresh" title="Refresh" className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--g-line)] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]">
					<RefreshCw className="h-3.5 w-3.5" />
				</button>
			}
		>
			<Realm_nav org_slug={org} slug={slug} realm={sidebar_realm}>
				<div className="flex flex-col gap-4">
					<div className="flex flex-wrap items-center gap-2">
						<button type="button" disabled={!can_run.ok} title={can_run.reason ?? undefined} onClick={() => set_picking(true)} className={`${PRIMARY} ml-auto`} data-testid="new-schedule"><Plus aria-hidden className="h-3.5 w-3.5" />Schedule</button>
					</div>
					{open ? null : <Msg_line msg={msg} />}
					{read.status === 'error' && !read.data ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{read.error}</p> : null}
					{picking && dialog_realm ? <Team_picker org={org} slug={slug} on_pick={(t) => { set_picking(false); set_creating(t); }} on_close={() => set_picking(false)} /> : null}
					<div className="overflow-x-auto rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]">
						{read.status === 'loading' ? <div className="h-[200px] animate-pulse" aria-busy="true" aria-label="Loading schedules" /> : null}
						{read.data && items.length === 0 ? (
							<p className="px-4 py-12 text-center text-[13px] text-[var(--g-ink-3)]">No schedules in this realm yet. Start one with <b>+ Schedule</b>, or with <b>Schedule</b> next to a team’s Run button.</p>
						) : null}
						{items.length ? (
							<table className="w-full text-left text-[12.5px]">
								<thead>
									<tr className="border-b border-[var(--g-line)] text-[10.5px] uppercase tracking-[0.07em] text-[var(--g-ink-3)]">
										<th className="px-4 py-2.5 font-semibold">Schedule</th>
										<th className="px-4 py-2.5 font-semibold">Team</th>
										<th className="px-4 py-2.5 font-semibold">When</th>
										<th className="px-4 py-2.5 font-semibold">Next run</th>
										<th className="px-4 py-2.5 font-semibold">On</th>
										<th className="px-4 py-2.5" />
									</tr>
								</thead>
								<tbody>
									{items.map((s) => (
										<tr key={s.schedule_id} onClick={() => set_open_id(s.schedule_id)} className="cursor-pointer border-b border-[var(--g-line-2)] last:border-b-0 hover:bg-[var(--g-soft)]" data-testid={`schedule-${s.schedule_id}`}>
											<td className="max-w-[260px] px-4 py-2.5">
												<button type="button" onClick={(e) => { e.stopPropagation(); set_open_id(s.schedule_id); }} className="block max-w-full truncate text-left text-[13px] font-semibold hover:underline">{s.name}</button>
											</td>
											<td className="g-mono max-w-[220px] truncate px-4 py-2.5 text-[12px] text-[var(--g-ink-2)]" title={team_label(s)}>{team_label(s)}</td>
											<td className="min-w-[140px] px-4 py-2.5">{describe_when(s.cron, s.timezone)}</td>
											<td className="min-w-[110px] px-4 py-2.5 text-[var(--g-ink-2)]"><Next_run s={s} /></td>
											<td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
												<On_switch s={s} disabled={!can_run.ok} title={s.paused_reason ? `Paused: ${s.paused_reason}` : can_run.reason ?? undefined} on_toggle={() => void toggle(s)} />
											</td>
											<td className="whitespace-nowrap px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
												<button type="button" disabled={!can_run.ok} onClick={() => void run_now(s)} className={`${ROW_ACTION_CLS} inline-flex items-center gap-1 whitespace-nowrap`}><Play aria-hidden className="h-3 w-3" />Run now</button>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						) : null}
					</div>
					<p className="text-[12px] text-[var(--g-ink-3)]">A schedule’s runs start as its owner. A time is skipped while its last run is still going (unless the schedule allows overlap); with no daemon online it waits up to 10 minutes, then is missed.</p>
				</div>
			</Realm_nav>
			{open && !editing ? (
				<Schedule_drawer
					s={open}
					detail={detail}
					base={base}
					msg={msg}
					mine={open.owner_id === user?.id}
					is_admin={is_admin}
					can_run={can_run}
					on_run_now={() => void run_now(open)}
					on_toggle={() => void toggle(open)}
					on_edit={() => set_editing(open)}
					on_take_over={() => void take_over(open)}
					on_delete={() => remove(open)}
					on_close={() => { set_open_id(null); set_msg(null); }}
				/>
			) : null}
			{dialog_realm && editing?.team?.scope ? (
				<Run_in_realm_dialog scope={editing.team.scope} slug={editing.team.name} realm={dialog_realm} schedule={{ existing: editing, on_saved: (s) => { set_msg({ tone: 'ok', text: `${s.name} saved.` }); void read.reload(); if (open_id) void load_detail(open_id); } }} on_close={() => set_editing(null)} />
			) : null}
			{dialog_realm && creating ? (
				<Run_in_realm_dialog scope={creating.scope} slug={creating.slug} realm={dialog_realm} schedule={{ on_saved: (s) => { set_msg({ tone: 'ok', text: `${s.name} created.` }); void read.reload(); } }} on_close={() => set_creating(null)} />
			) : null}
		</Graphite_shell>
	);
}

function On_switch({ s, disabled, title, on_toggle }: { s: Schedule; disabled: boolean; title?: string; on_toggle: () => void }) {
	return (
		<button type="button" role="switch" aria-checked={s.enabled} aria-label={`${s.name} on`} disabled={disabled} title={title ?? (s.enabled ? 'On — click to switch it off' : 'Off — click to switch it on')} onClick={on_toggle} className={`relative h-5 w-9 rounded-full border-2 border-[var(--g-acc)] transition-colors disabled:cursor-not-allowed ${s.enabled ? 'bg-[var(--g-acc)]' : 'bg-[var(--g-panel)]'}`}>
			<span className={`absolute top-[2px] h-3 w-3 rounded-full transition-all ${s.enabled ? 'left-[18px] bg-[var(--g-on-acc)]' : 'left-[2px] bg-[var(--g-acc)]'}`} />
		</button>
	);
}

/** A schedule's drawer: what it is, its last result and history, the next times, and what can be done to it. */
function Schedule_drawer({ s, detail, base, msg, mine, is_admin, can_run, on_run_now, on_toggle, on_edit, on_take_over, on_delete, on_close }: {
	s: Schedule;
	detail: Schedule_detail | 'loading' | null;
	base: string;
	msg: Msg;
	mine: boolean;
	is_admin: boolean;
	can_run: { ok: boolean; reason?: string | null };
	on_run_now: () => void;
	on_toggle: () => void;
	on_edit: () => void;
	on_take_over: () => void;
	on_delete: () => Promise<void>;
	on_close: () => void;
}) {
	const [confirm, set_confirm] = useState(false);
	useEffect(() => {
		const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') on_close(); };
		window.addEventListener('keydown', esc);
		return () => window.removeEventListener('keydown', esc);
	}, [on_close]);
	const when = describe_when(s.cron, s.timezone);
	const r = s.last_result ? RESULT[s.last_result] : null;
	return (
		<div className="fixed inset-0 z-50 flex justify-end bg-[var(--g-backdrop)]" role="dialog" aria-label={`Schedule ${s.name}`} onMouseDown={(e) => { if (e.target === e.currentTarget) on_close(); }}>
			<div className="flex h-full w-[520px] max-w-full flex-col gap-5 overflow-y-auto border-l border-[var(--g-line-strong)] bg-[var(--g-panel)] px-7 py-6 shadow-[var(--g-drawer-shadow)]">
				<div className="flex items-start gap-3">
					<div className="min-w-0">
						<h2 className="truncate text-[18px] font-semibold">{s.name}</h2>
					</div>
					<span className="ml-auto mt-1.5 inline-flex items-center gap-2"><span className="text-[12px] font-semibold text-[var(--g-ink-2)]" aria-hidden>{s.enabled ? 'On' : 'Off'}</span><On_switch s={s} disabled={!can_run.ok} title={can_run.reason ?? undefined} on_toggle={on_toggle} /></span>
					<button type="button" onClick={on_close} aria-label="Close" className="mt-1 text-[var(--g-ink-3)] hover:text-[var(--g-ink)]"><X className="h-4 w-4" /></button>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<button type="button" disabled={!can_run.ok} title={can_run.reason ?? undefined} onClick={on_run_now} className={PRIMARY}>Run now</button>
					<button type="button" disabled={!can_run.ok || !s.team?.scope} title={s.team?.scope ? undefined : 'Its team is no longer published'} onClick={on_edit} className={ROW_ACTION_CLS}>Edit…</button>
					{!mine && is_admin ? <button type="button" onClick={on_take_over} className={ROW_ACTION_CLS} title="Its runs start as you from now on">Take over</button> : null}
					{confirm ? (
						<span className="ml-auto inline-flex items-center gap-1.5">
							<span className="text-[12px] text-[var(--g-ink-2)]">Delete this schedule?</span>
							<button type="button" onClick={() => void on_delete()} className="rounded-md bg-[var(--g-bad)] px-2.5 py-1 text-[12px] font-semibold text-[var(--g-on-color)]">Delete</button>
							<button type="button" onClick={() => set_confirm(false)} className={ROW_ACTION_CLS}>Keep</button>
						</span>
					) : (
						<button type="button" disabled={!can_run.ok} onClick={() => set_confirm(true)} className="ml-auto text-[12px] font-semibold text-[var(--g-bad)] hover:underline disabled:opacity-45">Delete…</button>
					)}
				</div>
				<Msg_line msg={msg} />
				{s.paused_reason ? <p className="text-[12.5px] text-[var(--g-bad)]">Paused: {s.paused_reason}</p> : null}

				<dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2 text-[12.5px]">
					<dt className={LABEL}>Team</dt>
					<dd className="g-mono truncate">{team_label(s)}</dd>
					<dt className={LABEL}>When</dt>
					<dd>{when}{when.startsWith(s.cron) ? null : <span className="g-mono ml-2 text-[11px] text-[var(--g-ink-3)]">{s.cron}</span>}</dd>
					<dt className={LABEL}>Next run</dt>
					<dd className="text-[var(--g-ink-2)]"><Next_run s={s} /></dd>
					<dt className={LABEL}>Owner</dt>
					<dd className="text-[var(--g-ink-2)]">{mine ? 'You' : person(s.owner)}</dd>
					<dt className={LABEL}>Overlap</dt>
					<dd className="text-[var(--g-ink-2)]">{s.overlap === 'allow' ? 'Starts a run even if the last one is still running' : 'Skips a time while the last run is still running'}</dd>
					<dt className={LABEL}>Last</dt>
					<dd>
						{r ? (
							<span className="inline-flex items-center gap-1.5">
								<span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: r.color }} />
								{s.last_result === 'started' && s.last_run_id ? <Link to={`${base}/runs/${encodeURIComponent(s.last_run_id)}`} className="hover:underline">{r.label}</Link> : r.label}
								<span className="text-[11px] text-[var(--g-ink-3)]">{relative_time(s.last_fired_at)}</span>
							</span>
						) : <span className="text-[var(--g-ink-3)]">not yet</span>}
						{s.last_reason && s.last_result !== 'started' ? <span className="block text-[11px] text-[var(--g-ink-3)]">{s.last_reason}</span> : null}
					</dd>
				</dl>

				<section aria-label="History" data-testid={`history-${s.schedule_id}`} className="flex flex-col gap-4">
					{detail === 'loading' ? <span className="text-[12.5px] text-[var(--g-ink-3)]">Loading…</span> : null}
					{detail && detail !== 'loading' ? (
						<>
							<div>
								<p className={LABEL}>History</p>
								{detail.fires.length ? (
									<ul className="mt-1.5 grid gap-1 text-[12.5px]">
										{detail.fires.map((f, i) => (
											<li key={`${f.at}-${i}`} className="flex flex-wrap gap-x-2">
												<span className="g-mono w-[150px] shrink-0 text-[var(--g-ink-3)]">{format_in_tz(f.at, s.timezone)}</span>
												<span style={{ color: RESULT[f.result].color }}>{RESULT[f.result].label}</span>
												{f.run_id ? <Link to={`${base}/runs/${encodeURIComponent(f.run_id)}`} className="text-[var(--g-acc)] hover:underline">run</Link> : null}
												{f.reason ? <span className="text-[var(--g-ink-3)]">{f.reason}</span> : null}
											</li>
										))}
									</ul>
								) : <p className="mt-1.5 text-[12.5px] text-[var(--g-ink-3)]">It hasn’t fired yet.</p>}
							</div>
							<div>
								<p className={LABEL}>Next times</p>
								{detail.upcoming.length ? (
									<ul className="g-mono mt-1.5 grid gap-0.5 text-[12.5px] text-[var(--g-ink-2)]">{detail.upcoming.map((t) => <li key={t}>{format_in_tz(t, s.timezone)}</li>)}</ul>
								) : <p className="mt-1.5 text-[12.5px] text-[var(--g-ink-3)]">{s.enabled ? 'None.' : 'None while it’s switched off.'}</p>}
							</div>
						</>
					) : null}
				</section>
			</div>
		</div>
	);
}

/** "+ Schedule": which of the realm's teams (published ones; a CLI-installed team has no catalog id to schedule). */
function Team_picker({ org, slug, on_pick, on_close }: { org: string; slug: string; on_pick: (t: { scope: string; slug: string }) => void; on_close: () => void }) {
	const teams = use_bff_read<Realm_teams_data>('/v1/realm_teams/get', { org_slug: org, slug, limit: 100, offset: 0 }, { fallback_error: 'Could not load the realm’s teams.' });
	const rows = (teams.data?.items ?? []).filter((t) => t.team_id && t.scope);
	const [pick, set_pick] = useState('');
	return (
		<div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] px-4 py-3" data-testid="schedule-team-picker">
			<span className="text-[12.5px] text-[var(--g-ink-2)]">Schedule which team?</span>
			<select aria-label="Team" value={pick} onChange={(e) => set_pick(e.target.value)} className={INPUT}>
				<option value="">{teams.status === 'loading' ? 'Loading…' : rows.length ? 'Choose a team…' : 'No published teams in this realm'}</option>
				{rows.map((t) => <option key={`${t.scope}/${t.slug}`} value={`${t.scope}/${t.slug}`}>{t.label === `@${t.scope}/${t.slug}` ? t.label : `${t.label} (@${t.scope}/${t.slug})`}</option>)}
			</select>
			<button type="button" disabled={!pick} onClick={() => { const [scope, ...rest] = pick.split('/'); on_pick({ scope, slug: rest.join('/') }); }} className={PRIMARY}>Next</button>
			<button type="button" onClick={on_close} className={ROW_ACTION_CLS}>Cancel</button>
			{teams.error && !teams.data ? <p role="alert" className="w-full text-[12px] text-[var(--g-bad)]">{teams.error}</p> : null}
		</div>
	);
}
