/**
 * Publish: version (suggested from the change set), release notes drafted
 * from the diff, checks, Marketplace listing, then optionally upgrade the
 * realms that already run this team.
 *
 * Read: one `POST /v1/team_page/get {view: 'installs'}` (current version +
 * where it's installed; 404 = first publish).
 * Writes: the builder's draft is saved (`teams/create` on a first publish, then its changed files), then
 * `/v1/teams/publish` publishes that draft, then `/v1/realms/add_team` (the team and new version by id) per ticked realm.
 */
import { hug_warning_text } from '@/lib/realm_teams';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAuth, useAuthFetch } from '@/lib/auth_context';
import { api_message } from '@/lib/use_bff_read';
import type { GeneratedTeam } from '@/lib/builder/store';
import type { Problem } from '@/lib/builder/checks';
import { diff_teams, release_notes } from '@/lib/builder/graph_ops';
import { next_version, publish_body, suggest_bump, team_scope, team_slug, type Bump } from '@/lib/builder/publish';
import type { Draft_ref } from '@/components/gbuilder/gb_app';
import type { Team_install, Team_page_data } from '@/lib/team_page';
import { team_href } from '@/lib/team_page';

/** Core's publish errors name the version that's taken or the current latest. */
export function version_clash(message: string): string | null {
	const m = /Version (\d+\.\d+\.\d+\S*) already exists/i.exec(message) ?? /older than (\d+\.\d+\.\d+[^,\s]*), the highest version/i.exec(message);
	return m ? m[1] : null;
}

const BUMPS: Array<{ id: Bump; label: string; hint: string }> = [
	{ id: 'patch', label: 'Patch', hint: 'fixes, wording' },
	{ id: 'minor', label: 'Minor', hint: 'new phases' },
	{ id: 'major', label: 'Major', hint: 'breaking inputs' },
];

/** `a` is higher than `b` (x.y.z; a pre-release sorts below its release). */
export function version_higher(a: string, b: string): boolean {
	const parse = (v: string) => { const [core, pre] = v.split('-', 2); return { n: core.split('.').map(Number), pre: pre ?? null }; };
	const x = parse(a); const y = parse(b);
	for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) > (y.n[i] ?? 0);
	if (x.pre === y.pre) return false;
	return x.pre === null ? true : y.pre === null ? false : x.pre > y.pre;
}

const SEMVER = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/;

export function Gb_publish({ team, baseline, problems, draft_team_id, save_draft, intent, on_close, on_published }: {
	team: GeneratedTeam;
	/** What the identity step chose for a new team: its visibility and first version (PLAN-team-bundle S3). */
	intent?: { visibility: 'private' | 'public'; version: string } | null;
	/** What the team looked like when opened (for the change set). */
	baseline: GeneratedTeam | null;
	problems: Problem[];
	/** The saved team the builder edits, if any. */
	draft_team_id: string | null;
	/** Save the builder's draft now (into `adopt`, a team this dialog found or created). */
	save_draft: (adopt?: Draft_ref | { team_id: string; version_id: null }) => Promise<Draft_ref | string>;
	on_close: () => void;
	on_published: (version: string, draft: Draft_ref, visibility: 'public' | 'private') => void;
}) {
	const auth_fetch = useAuthFetch();
	const { scopes, user } = useAuth();
	const fallback = scopes[0]?.slug ?? user?.username ?? '';
	// The scope is the team's, fixed at create (PLAN-team-bundle S2/S3): shown, never chosen here.
	const scope = team_scope(team, fallback);
	const slug = team_slug(team);
	const changes = useMemo(() => diff_teams(baseline, team), [baseline, team]);
	const [loading, set_loading] = useState(true);
	const [current, set_current] = useState<string | null>(null);
	const [team_id, set_team_id] = useState<string | null>(null);
	const [installs, set_installs] = useState<Team_install[]>([]);
	const [bump, set_bump] = useState<Bump>(suggest_bump(changes));
	const [version_text, set_version_text] = useState('');
	const [notes, set_notes] = useState(release_notes(changes));
	// Public (on the marketplace) or private to the scope's members; a new team starts private (PLAN-team-visibility §3.3).
	const [listed, set_listed] = useState(false);
	const [upgrade, set_upgrade] = useState<Set<string>>(new Set());
	const [busy, set_busy] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	const [done, set_done] = useState<{ version: string; upgraded: string[]; failed: string[]; warned: string[] } | null>(null);

	useEffect(() => {
		let live = true;
		set_loading(true);
		auth_fetch('/v1/team_page/get', { method: 'POST', body: JSON.stringify({ scope, name: slug, view: 'installs' }) })
			.then(async (res) => {
				const p = await res.json().catch(() => null);
				if (!live) return;
				const d = res.ok && p?.ok ? (p.data as Team_page_data) : null;
				const latest = d?.team.latest_version && d.team.latest_version !== '0.0.0' ? d.team.latest_version : null;
				set_current(latest);
				set_team_id(d?.team.id ?? null);
				// A published team keeps its visibility until changed; a new one starts as the identity step chose.
				set_listed(d && d.team.visibility !== 'draft' ? d.team.visibility === 'public' : intent?.visibility === 'public');
				set_version_text(latest ? next_version(latest, suggest_bump(changes)) : intent?.version ?? '0.1.0');
				const items = d?.installs?.items ?? [];
				set_installs(items);
				set_upgrade(new Set(items.map((i) => i.realm_id)));
			})
			.catch(() => { if (live) { set_current(null); set_installs([]); } })
			.finally(() => { if (live) set_loading(false); });
		return () => { live = false; };
	}, [auth_fetch, scope, slug]);

	const errors = problems.filter((p) => p.level === 'error');
	const warnings = problems.filter((p) => p.level === 'warning');
	// Every publish names its version (PLAN-team-bundle S2/S3): typed, or filled by patch / minor / major.
	const version = version_text.trim();
	const version_problem = !SEMVER.test(version) ? 'A version like 1.2.0.' : current && !version_higher(version, current) ? `Higher than ${current}.` : null;
	function pick_bump(b: Bump) { set_bump(b); if (current) set_version_text(next_version(current, b)); }

	async function publish() {
		set_busy(true); set_error(null);
		try {
			// PLAN-team-bundle §2.6 / S1.3c: the builder's draft is saved (the team created on its first publish,
			// with its first draft), then that draft is published.
			let adopt: Draft_ref | { team_id: string; version_id: null } | undefined;
			if (!team_id) {
				const c = await auth_fetch('/v1/teams/create', { method: 'POST', body: JSON.stringify({ name: slug, scope, description: team.description || '' }) });
				const cp = await c.json().catch(() => null);
				if (!c.ok || !cp?.ok || !cp.data?.id || !cp.data?.version_id) { set_error(api_message(cp, 'Couldn’t create the team.')); return; }
				adopt = { team_id: String(cp.data.id), version_id: String(cp.data.version_id) };
				set_team_id(adopt.team_id);
			} else if (team_id !== draft_team_id) {
				adopt = { team_id, version_id: null };
			}
			const draft = await save_draft(adopt);
			if (typeof draft === 'string') { set_error(draft); return; }
			const body = publish_body(team, { scope, version, changelog: notes, listed, version_id: draft.version_id });
			const res = await auth_fetch('/v1/teams/publish', { method: 'POST', body: JSON.stringify(body) });
			const p = await res.json().catch(() => null);
			if (!res.ok || !p?.ok) {
				const msg = api_message(p, 'Publish failed.');
				// Version clash: Core says which version is taken / latest — re-base the bump on it.
				const taken = version_clash(msg);
				if (taken) { set_current(taken); set_bump('patch'); set_version_text(next_version(taken, 'patch')); set_error(`${msg} Pick the next version below and publish again.`); return; }
				set_error(msg);
				return;
			}
			const v = String(p.data?.version ?? version);
			// The realms move to the version just published, by id (PLAN-team-bundle S4.1).
			const published = { team_id: String(p.data?.id ?? ''), version_id: String(p.data?.version_id ?? '') };
			const upgraded: string[] = []; const failed: string[] = []; const warned: string[] = [];
			for (const i of installs.filter((x) => upgrade.has(x.realm_id))) {
				const r = published.team_id && published.version_id
					? await auth_fetch('/v1/realms/add_team', { method: 'POST', body: JSON.stringify({ realm_id: i.realm_id, ...published }) }).catch(() => null)
					: null;
				const rp = r ? await r.json().catch(() => null) : null;
				(r?.ok && rp?.ok ? upgraded : failed).push(i.realm_slug);
				const t = r?.ok && rp?.ok ? hug_warning_text(rp?.hug_channel_warnings ?? rp?.data?.hug_channel_warnings) : null;
				if (t) warned.push(`${i.realm_slug}: ${t}`);
			}
			set_done({ version: v, upgraded, failed, warned });
			on_published(v, draft, listed ? 'public' : 'private');
		} catch {
			set_error('Network error — try again.');
		} finally {
			set_busy(false);
		}
	}

	return (
		<div className="fixed inset-0 z-50 grid place-items-center bg-[var(--g-backdrop)] p-4 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) on_close(); }}>
			<div role="dialog" aria-modal="true" aria-label="Publish team" className="w-full max-w-[640px] rounded-2xl border border-[var(--g-line)] bg-[var(--g-panel)] shadow-[var(--g-pop-shadow)]">
				<div className="flex items-center gap-3 border-b border-[var(--g-line)] px-5 py-3.5">
					<b className="text-[16px]">Publish</b>
					<span className="g-mono rounded bg-[var(--g-soft)] px-1.5 py-0.5 text-[12px] text-[var(--g-ink-2)]">@{scope}/{slug}</span>
					<button type="button" aria-label="Close" onClick={on_close} disabled={busy} className="ml-auto text-[var(--g-ink-3)] hover:text-[var(--g-ink)]">✕</button>
				</div>
				{done ? (
					<div className="px-5 py-8 text-center" data-testid="publish-done">
						<div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--g-ok-soft)] text-[22px] text-[var(--g-ok)]">✓</div>
						<h3 className="mt-3 text-[18px] font-semibold">v{done.version} is live</h3>
						{done.upgraded.length ? <p className="mt-1 text-[13px] text-[var(--g-ink-3)]">Upgraded {done.upgraded.join(', ')}.</p> : null}
						{done.failed.length ? <p role="alert" className="mt-1 text-[13px] text-[var(--g-bad)]">Couldn’t upgrade {done.failed.join(', ')} — retry from the team’s Installs tab.</p> : null}
						{done.warned.length ? <p role="note" className="mt-1 text-[13px] text-[var(--g-warn-text)]" data-testid="hug-channel-warnings">Check its Hug channels — {done.warned.join(' · ')}.</p> : null}
						<p className="g-mono mt-3 text-[12px] text-[var(--g-ink-3)]">cliq team install @{scope}/{slug}</p>
						<div className="mt-5 flex justify-center gap-2">
							<button type="button" onClick={on_close} className="rounded-md border border-[var(--g-line)] px-3 py-1.5 text-[13px]">Keep editing</button>
							<Link to={team_href(scope, slug)} className="rounded-md bg-[var(--g-acc)] px-3 py-1.5 text-[13px] font-semibold text-[var(--g-on-acc)]">Open team →</Link>
						</div>
					</div>
				) : (
					<>
						<div className="grid max-h-[70vh] gap-5 overflow-y-auto px-5 py-4">
							<div>
								<p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--g-ink-3)]">Version <span className="normal-case tracking-normal">{loading ? '· checking…' : current ? `· now ${current}` : '· first release'}</span></p>
								{loading ? null : (
									<>
										<input aria-label="Version" value={version_text} onChange={(e) => set_version_text(e.target.value)} className="g-mono w-[160px] rounded-md border border-[var(--g-line)] bg-[var(--g-bg)] px-2 py-1.5 text-[14px] text-[var(--g-ink)] outline-none focus:border-[var(--g-acc-line)]" />
										{version_problem ? <span role="status" className="ml-2 text-[12px] text-[var(--g-bad)]">{version_problem}</span> : null}
										{current ? (
											<div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Version bump">
												{BUMPS.map((b) => (
													<button key={b.id} type="button" role="radio" aria-checked={bump === b.id && version === next_version(current, b.id)} onClick={() => pick_bump(b.id)} className={`rounded-xl border px-3 py-2.5 text-left ${bump === b.id && version === next_version(current, b.id) ? 'border-[var(--g-acc)] bg-[var(--g-acc-soft)]' : 'border-[var(--g-line)]'}`}>
														<b className="text-[13.5px]">{b.label} <span className="g-mono font-normal text-[var(--g-acc)]">{next_version(current, b.id)}</span></b>
														<span className="block text-[11.5px] text-[var(--g-ink-3)]">{b.hint}{suggest_bump(changes) === b.id ? ' · suggested' : ''}</span>
													</button>
												))}
											</div>
										) : null}
									</>
								)}
							</div>
							<div>
								<div className="mb-2 flex items-center"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--g-ink-3)]">Release notes</p>
									{changes.length ? <button type="button" onClick={() => set_notes(release_notes(changes))} className="ml-auto rounded-full bg-[rgba(155,140,255,.14)] px-2.5 py-0.5 text-[11.5px] text-[var(--g-acc-text)]">✦ Draft from your changes</button> : null}</div>
								<textarea aria-label="Release notes" value={notes} onChange={(e) => set_notes(e.target.value)} rows={4} placeholder="What’s new in this version…" className="w-full resize-y rounded-lg border border-[var(--g-line)] bg-[var(--g-bg)] px-3 py-2 text-[12.5px] text-[var(--g-ink)] outline-none focus:border-[var(--g-acc-line)]" />
							</div>
							<div>
								<p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--g-ink-3)]">Checks</p>
								<div className="flex flex-wrap gap-1.5" data-testid="publish-checks">
									{!errors.length ? <span className="rounded-full bg-[var(--g-ok-soft)] px-2.5 py-0.5 text-[12px] text-[var(--g-ok)]">✓ Valid workflow</span> : null}
									{errors.map((p) => <span key={p.id} className="rounded-full bg-[var(--g-bad-soft)] px-2.5 py-0.5 text-[12px] text-[var(--g-bad)]">✕ {p.phase && !p.message.startsWith(p.phase) ? `${p.phase}: ` : ''}{p.message}</span>)}
									{warnings.map((p) => <span key={p.id} className="rounded-full bg-[var(--g-warn-soft)] px-2.5 py-0.5 text-[12px] text-[var(--g-warn-text)]">! {p.phase && !p.message.startsWith(p.phase) ? `${p.phase}: ` : ''}{p.message}</span>)}
								</div>
							</div>
							<div className="grid gap-4 md:grid-cols-2">
								<label className="flex items-start gap-2.5 text-[13px]">
									<input type="checkbox" checked={listed} onChange={(e) => set_listed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--g-acc)]" />
									<span>Public (on the marketplace)<span className="block text-[11.5px] text-[var(--g-ink-3)]">Off = private: only the scope’s members see and install it.</span></span>
								</label>
								{installs.length ? (
									<div>
										<p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--g-ink-3)]">Then update realms</p>
										{installs.map((i) => (
											<label key={i.realm_id} className="flex items-center gap-2 py-0.5 text-[13px]">
												<input type="checkbox" checked={upgrade.has(i.realm_id)} onChange={(e) => set_upgrade((s) => { const n = new Set(s); if (e.target.checked) n.add(i.realm_id); else n.delete(i.realm_id); return n; })} className="h-4 w-4 accent-[var(--g-acc)]" />
												{i.realm_name || i.realm_slug}
												<span className="g-mono ml-auto text-[11.5px] text-[var(--g-ink-3)]">{i.version ?? '—'} → {version}</span>
											</label>
										))}
									</div>
								) : null}
							</div>
							{error ? <p role="alert" className="text-[12.5px] text-[var(--g-bad)]">{error}</p> : null}
						</div>
						<div className="flex items-center gap-2 border-t border-[var(--g-line)] px-5 py-3.5">
							<p className="text-[12px] text-[var(--g-ink-3)]">{errors.length ? 'Fix the errors above to publish.' : `Publishing makes ${version} installable.`}</p>
							<button type="button" onClick={on_close} disabled={busy} className="ml-auto rounded-md border border-[var(--g-line)] px-3 py-1.5 text-[13px]">Cancel</button>
							<button type="button" onClick={() => void publish()} disabled={busy || loading || errors.length > 0 || Boolean(version_problem)} className="rounded-md bg-[var(--g-acc)] px-4 py-1.5 text-[13px] font-semibold text-[var(--g-on-acc)] disabled:opacity-40">{busy ? 'Publishing…' : `Publish ${version}`}</button>
						</div>
					</>
				)}
			</div>
		</div>
	);
}
