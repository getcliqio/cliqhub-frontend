/**
 * Realm › Schedules (PLAN-scheduled-runs.md): the realm's scheduled runs — name and team, when (in words, the cron
 * underneath), owner, next run, last result, on/off. New and Edit open the run dialog in schedule mode (the team's
 * inputs plus a "when"). Reads Core's `schedules/get` (BFF pass-through); a row's History is `schedules/get_by_id`.
 * Who may change a schedule (its owner, or a realm admin) is Core's check; errors say so.
 */
import { Fragment, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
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

const person = (p: Schedule['owner']) => p?.display_name || p?.username || 'someone no longer here';
const team_label = (s: Schedule) => (s.team ? `@${s.team.scope ?? '?'}/${s.team.name}` : 'a team no longer published');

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
	const [msg, set_msg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const [editing, set_editing] = useState<Schedule | null>(null);
	const [creating, set_creating] = useState<{ scope: string; slug: string } | null>(null);
	const [picking, set_picking] = useState(false);
	const [confirm, set_confirm] = useState<string | null>(null);
	const [history, set_history] = useState<Record<string, Schedule_detail | 'loading'>>({});

	async function post(path: string, body: Record<string, unknown>, ok_text: string | ((d: Record<string, unknown>) => string)) {
		set_msg(null);
		try {
			const res = await auth_fetch(path, { method: 'POST', body: JSON.stringify(body) });
			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.ok) { set_msg({ tone: 'bad', text: api_message(payload, 'Request failed.') }); return; }
			set_msg({ tone: 'ok', text: typeof ok_text === 'string' ? ok_text : ok_text(payload.data ?? {}) });
			await read.reload();
		} catch {
			set_msg({ tone: 'bad', text: 'Network error — check your connection.' });
		}
	}
	const run_now = (s: Schedule) => post('/v1/schedules/run_now', { schedule_id: s.schedule_id }, (d) => (d.result === 'started' ? `${s.name}: a run started.` : `${s.name}: ${String(d.result)}${d.reason ? ` — ${String(d.reason)}` : ''}.`));
	const toggle = (s: Schedule) => post('/v1/schedules/update', { schedule_id: s.schedule_id, enabled: !s.enabled }, `${s.name} ${s.enabled ? 'switched off' : 'switched on'}.`);
	const take_over = (s: Schedule) => post('/v1/schedules/update', { schedule_id: s.schedule_id, take_over: true }, `${s.name} is yours now; its runs start as you.`);
	const remove = (s: Schedule) => post('/v1/schedules/delete', { schedule_id: s.schedule_id }, `${s.name} deleted.`).then(() => set_confirm(null));

	async function toggle_history(s: Schedule) {
		if (history[s.schedule_id]) { set_history(({ [s.schedule_id]: _gone, ...rest }) => rest); return; }
		set_history((h) => ({ ...h, [s.schedule_id]: 'loading' }));
		try {
			const res = await auth_fetch('/v1/schedules/get_by_id', { method: 'POST', body: JSON.stringify({ schedule_id: s.schedule_id }) });
			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.ok) throw new Error(api_message(payload, 'Could not load its history.'));
			set_history((h) => ({ ...h, [s.schedule_id]: payload.data as Schedule_detail }));
		} catch (e) {
			set_history(({ [s.schedule_id]: _gone, ...rest }) => rest);
			set_msg({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not load its history.' });
		}
	}

	const dialog_realm = sidebar_realm ? { id: sidebar_realm.id, slug: sidebar_realm.slug, name: sidebar_realm.name, org_id: sidebar_realm.org_id } : null;

	return (
		<Graphite_shell
			data={overview.data}
			current_realm_id={realm_id}
			title="Schedules"
			actions={
				<span className="inline-flex items-center gap-2">
					<button type="button" disabled={!can_run.ok} title={can_run.reason ?? undefined} onClick={() => set_picking(true)} className={PRIMARY} data-testid="new-schedule">New schedule</button>
					<button type="button" onClick={() => void read.reload()} aria-label="Refresh" title="Refresh" className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--g-line)] text-[var(--g-ink-3)] hover:text-[var(--g-ink)]">
						<RefreshCw className="h-3.5 w-3.5" />
					</button>
				</span>
			}
		>
			<Realm_nav org_slug={org} slug={slug} realm={sidebar_realm}>
				<div className="flex flex-col gap-4">
					{msg ? <p role={msg.tone === 'bad' ? 'alert' : 'status'} className={`text-[12.5px] ${msg.tone === 'bad' ? 'text-[var(--g-bad)]' : 'text-[var(--g-ok)]'}`}>{msg.text}</p> : null}
					{read.status === 'error' && !read.data ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{read.error}</p> : null}
					{picking && dialog_realm ? <Team_picker org={org} slug={slug} on_pick={(t) => { set_picking(false); set_creating(t); }} on_close={() => set_picking(false)} /> : null}
					<div className="overflow-hidden rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)]">
						{read.status === 'loading' ? <div className="h-[200px] animate-pulse" aria-busy="true" aria-label="Loading schedules" /> : null}
						{read.data && items.length === 0 ? (
							<p className="px-4 py-12 text-center text-[13px] text-[var(--g-ink-3)]">No schedules in this realm yet. Start a team on a schedule with <b>New schedule</b>, or <b>Schedule…</b> on a team’s page.</p>
						) : null}
						{items.length ? (
							<table className="w-full text-left text-[12.5px]">
								<thead>
									<tr className="border-b border-[var(--g-line)] text-[10.5px] uppercase tracking-[0.07em] text-[var(--g-ink-3)]">
										<th className="px-4 py-2.5 font-semibold">Schedule</th>
										<th className="px-4 py-2.5 font-semibold">When</th>
										<th className="px-4 py-2.5 font-semibold">Owner</th>
										<th className="px-4 py-2.5 font-semibold">Next run</th>
										<th className="px-4 py-2.5 font-semibold">Last</th>
										<th className="px-4 py-2.5 font-semibold">On</th>
										<th className="px-4 py-2.5" />
									</tr>
								</thead>
								<tbody>
									{items.map((s) => {
										const mine = s.owner_id === user?.id;
										const r = s.last_result ? RESULT[s.last_result] : null;
										const h = history[s.schedule_id];
										return (
											<Fragment key={s.schedule_id}>
												<tr className="border-b border-[var(--g-line-2)] align-top last:border-b-0" data-testid={`schedule-${s.schedule_id}`}>
													<td className="max-w-[240px] px-4 py-2.5">
														<span className="block truncate text-[13px] font-semibold">{s.name}</span>
														<span className="g-mono block truncate text-[11px] text-[var(--g-ink-3)]">{team_label(s)}</span>
													</td>
													<td className="px-4 py-2.5">
														<span className="block whitespace-nowrap">{describe_when(s.cron, s.timezone)}</span>
														{describe_when(s.cron, s.timezone).startsWith(s.cron) ? null : <span className="g-mono block text-[11px] text-[var(--g-ink-3)]">{s.cron}</span>}
													</td>
													<td className="whitespace-nowrap px-4 py-2.5 text-[var(--g-ink-2)]">{mine ? 'You' : person(s.owner)}</td>
													<td className="whitespace-nowrap px-4 py-2.5 text-[var(--g-ink-2)]">
														{!s.enabled ? '—' : s.waiting_since ? <span className="text-[var(--g-warn-text)]">waiting for a daemon</span> : s.next_run_at ? format_in_tz(s.next_run_at, s.timezone) : '—'}
													</td>
													<td className="px-4 py-2.5">
														{r ? (
															<span title={s.last_reason ?? undefined} className="inline-flex items-center gap-1.5">
																<span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: r.color }} />
																{s.last_result === 'started' && s.last_run_id ? <Link to={`${base}/runs/${encodeURIComponent(s.last_run_id)}`} className="hover:underline">{r.label}</Link> : r.label}
																<span className="text-[11px] text-[var(--g-ink-3)]">{relative_time(s.last_fired_at)}</span>
															</span>
														) : <span className="text-[var(--g-ink-3)]">not yet</span>}
														{s.last_reason && s.last_result !== 'started' ? <span className="block max-w-[220px] text-[11px] text-[var(--g-ink-3)]">{s.last_reason}</span> : null}
													</td>
													<td className="px-4 py-2.5">
														<button type="button" role="switch" aria-checked={s.enabled} aria-label={`${s.name} on`} disabled={!can_run.ok} title={s.paused_reason ?? can_run.reason ?? undefined} onClick={() => void toggle(s)} className={`relative h-5 w-9 rounded-full transition-colors disabled:opacity-45 ${s.enabled ? 'bg-[var(--g-ok)]' : 'bg-[var(--g-line-strong)]'}`}>
															<span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${s.enabled ? 'left-[18px]' : 'left-0.5'}`} />
														</button>
														{s.paused_reason ? <span className="mt-1 block max-w-[180px] text-[11px] text-[var(--g-bad)]">Paused: {s.paused_reason}</span> : null}
													</td>
													<td className="whitespace-nowrap px-4 py-2.5 text-right">
														{confirm === s.schedule_id ? (
															<span className="inline-flex gap-1.5">
																<button type="button" onClick={() => void remove(s)} className="rounded-md bg-[var(--g-bad)] px-2.5 py-1 text-[12px] font-semibold text-[var(--g-on-color)]">Delete</button>
																<button type="button" onClick={() => set_confirm(null)} className={ROW_ACTION_CLS}>Keep</button>
															</span>
														) : (
															<span className="inline-flex items-center gap-2">
																<button type="button" disabled={!can_run.ok} onClick={() => void run_now(s)} className={ROW_ACTION_CLS}>Run now</button>
																<button type="button" disabled={!can_run.ok || !s.team?.scope} title={s.team?.scope ? undefined : 'Its team is no longer published'} onClick={() => set_editing(s)} className={ROW_ACTION_CLS}>Edit…</button>
																<button type="button" onClick={() => void toggle_history(s)} aria-expanded={Boolean(h)} className={ROW_ACTION_CLS}>History</button>
																{!mine && is_admin ? <button type="button" onClick={() => void take_over(s)} className={ROW_ACTION_CLS} title="Its runs start as you from now on">Take over</button> : null}
																<button type="button" disabled={!can_run.ok} aria-label={`Delete ${s.name}`} onClick={() => set_confirm(s.schedule_id)} className="text-[12px] text-[var(--g-ink-3)] hover:text-[var(--g-bad)] disabled:opacity-45">Delete…</button>
															</span>
														)}
													</td>
												</tr>
												{h ? (
													<tr className="border-b border-[var(--g-line-2)] bg-[var(--g-soft)]" data-testid={`history-${s.schedule_id}`}>
														<td colSpan={7} className="px-4 py-3">
															{h === 'loading' ? <span className="text-[var(--g-ink-3)]">Loading…</span> : (
																<div className="grid gap-4 sm:grid-cols-2">
																	<div>
																		<p className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--g-ink-3)]">Last fires</p>
																		{h.fires.length ? (
																			<ul className="mt-1 grid gap-0.5">
																				{h.fires.map((f, i) => (
																					<li key={`${f.at}-${i}`} className="flex gap-2">
																						<span className="g-mono w-[150px] shrink-0 text-[var(--g-ink-3)]">{format_in_tz(f.at, s.timezone)}</span>
																						<span style={{ color: RESULT[f.result].color }}>{RESULT[f.result].label}</span>
																						{f.run_id ? <Link to={`${base}/runs/${encodeURIComponent(f.run_id)}`} className="text-[var(--g-acc)] hover:underline">run</Link> : null}
																						{f.reason ? <span className="text-[var(--g-ink-3)]">{f.reason}</span> : null}
																					</li>
																				))}
																			</ul>
																		) : <p className="mt-1 text-[var(--g-ink-3)]">It hasn’t fired yet.</p>}
																	</div>
																	<div>
																		<p className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--g-ink-3)]">Next times</p>
																		<ul className="g-mono mt-1 grid gap-0.5 text-[var(--g-ink-2)]">{h.upcoming.map((t) => <li key={t}>{format_in_tz(t, s.timezone)}</li>)}</ul>
																	</div>
																</div>
															)}
														</td>
													</tr>
												) : null}
											</Fragment>
										);
									})}
								</tbody>
							</table>
						) : null}
					</div>
					<p className="text-[12px] text-[var(--g-ink-3)]">A schedule’s runs start as its owner. A time is skipped while its last run is still going (unless the schedule allows overlap); with no daemon online it waits up to 10 minutes, then is missed.</p>
				</div>
			</Realm_nav>
			{dialog_realm && editing?.team?.scope ? (
				<Run_in_realm_dialog scope={editing.team.scope} slug={editing.team.name} realm={dialog_realm} schedule={{ existing: editing, on_saved: (s) => { set_msg({ tone: 'ok', text: `${s.name} saved.` }); void read.reload(); } }} on_close={() => set_editing(null)} />
			) : null}
			{dialog_realm && creating ? (
				<Run_in_realm_dialog scope={creating.scope} slug={creating.slug} realm={dialog_realm} schedule={{ on_saved: (s) => { set_msg({ tone: 'ok', text: `${s.name} created.` }); void read.reload(); } }} on_close={() => set_creating(null)} />
			) : null}
		</Graphite_shell>
	);
}

/** "New schedule": which of the realm's teams (published ones; a CLI-installed team has no catalog id to schedule). */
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
