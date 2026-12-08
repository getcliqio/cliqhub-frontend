import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOrgFetch } from '@/lib/org_context';
import { parse_run_inputs_text } from '@/lib/realm_teams_coverage';
import { ChannelUserPicker } from '@/components/channel_user_picker';
import { hub_payload } from '@/lib/hub_envelope';
import { Schedule_when_fields } from '@/components/schedule_when_fields';
import { from_cron, local_timezone, to_cron, type Schedule, type When } from '@/lib/schedules';

interface Input_spec {
	name: string;
	description?: string;
	required?: boolean;
	type?: string;
	label?: string;
	help?: string;
	/** For `select`: the values allowed. */
	choices?: string[];
	/** The team's default (a boolean starts ticked when it's true). */
	default?: unknown;
}

/** A spec's `choices` and `default` from the raw declaration. */
function spec_extras(raw: unknown): Pick<Input_spec, 'choices' | 'default'> {
	const r = (raw ?? {}) as { choices?: unknown; default?: unknown };
	return {
		...(Array.isArray(r.choices) ? { choices: r.choices.filter((c): c is string => typeof c === 'string') } : {}),
		...(r.default !== undefined ? { default: r.default } : {}),
	};
}

/**
 * A form value in the type the team declares: a boolean true / false, a number, a channel list; else text. The
 * daemon converts and checks again for every run, however it was started; this is what the form sends.
 */
function typed_value(spec: Input_spec, val: string): unknown {
	if (spec.type === 'boolean') return val === 'true';
	if (spec.type === 'number' && /^-?\d+(\.\d+)?$/.test(val)) return Number(val);
	if (spec.type === 'channel') return val.split(',').map((v) => v.trim()).filter(Boolean);
	return val;
}

/**
 * Inputs / metadata to seed the form with — used by "Run again" on
 * the run detail page to copy the previous run's inputs forward.
 *
 * Keys that match a declared team input go straight into that field.
 * Keys the team doesn't declare land in the Extras textarea as
 * `key=value` lines (matching the format that `parse_run_inputs_text`
 * emits — round-trip stable).
 */
export interface Run_prefill {
	inputs: Record<string, unknown>;
	run_name?: string | null;
	workspace_path?: string | null;
	source_run_id?: string | null;
}

/**
 * Coerce an arbitrary input value into the string a text field can
 * hold. Objects / arrays are JSON-stringified; the user can edit
 * the JSON in-place before submit.
 */
function coerce_prefill_value(v: unknown): string {
	if (v == null) return '';
	if (typeof v === 'string') return v;
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	try {
		return JSON.stringify(v);
	} catch {
		return String(v);
	}
}

/**
 * Split a prefill payload into (declared, extras) buckets based on
 * the team's declared input spec. Extras are formatted as one
 * `key=value` line per entry — the same shape the extras textarea
 * emits, so a round-trip through "Run again → submit" preserves
 * everything the parser can see.
 */
export function split_prefill_by_spec(
	prefill: Run_prefill,
	spec: readonly Input_spec[],
): { declared: Record<string, string>; extras_text: string } {
	const declared_names = new Set(spec.map((s) => s.name));
	const declared: Record<string, string> = {};
	const extras_lines: string[] = [];
	for (const [k, v] of Object.entries(prefill.inputs)) {
		if (declared_names.has(k)) {
			declared[k] = coerce_prefill_value(v);
			continue;
		}
		extras_lines.push(`${k}=${coerce_prefill_value(v)}`);
	}
	return { declared, extras_text: extras_lines.join('\n') };
}

function api_error_message(data: { error?: string | { message?: string } }): string {
	if (typeof data.error === 'string') return data.error;
	return data.error?.message ?? 'Request failed';
}

const MULTILINE_TOKENS = ['prompt', 'json', 'template', 'description'] as const;

/** A text area when the team declares `type: textarea`, or an untyped input is named like long text; else one line. */
function is_multiline_input(spec: Input_spec): boolean {
	if (spec.type === 'textarea') return true;
	if (spec.type) return false;
	const name = spec.name.toLowerCase();
	return MULTILINE_TOKENS.some((t) => name.includes(t));
}

/** As cliq reads it: required unless `required: false` or the team gives a default. */
function is_required(raw: unknown): boolean {
	const r = (raw ?? {}) as { required?: unknown; default?: unknown };
	return r.required !== false && r.default === undefined;
}

/** Placeholder for a field left blank: what the team uses instead. */
function default_hint(spec: Input_spec): string | undefined {
	return spec.default !== undefined && spec.default !== '' ? `Default: ${String(spec.default)}` : undefined;
}

/** Red star for a required input, "optional" for the rest. */
function Required_mark({ required }: { required?: boolean }) {
	return required
		? <span className="ml-1 text-red-500" title="Required">*</span>
		: <span className="ml-1.5 font-sans text-[10px] font-normal text-slate-400">optional</span>;
}

function normalize_inputs(raw: unknown): Input_spec[] {
	if (!raw) return [];
	if (Array.isArray(raw)) {
		return raw
			.filter((i: unknown): i is Input_spec =>
				!!i
				&& typeof i === 'object'
				&& typeof (i as { name?: unknown }).name === 'string'
				&& !!(i as { name: string }).name.trim(),
			)
			.map((i) => ({
				name: i.name.trim(),
				description: typeof i.description === 'string' ? i.description : undefined,
				required: is_required(i),
				type: typeof (i as { type?: unknown }).type === 'string' ? (i as { type: string }).type : undefined,
				label: typeof (i as { label?: unknown }).label === 'string' ? (i as { label: string }).label : undefined,
				help: typeof (i as { help?: unknown }).help === 'string' ? (i as { help: string }).help : undefined,
				...spec_extras(i),
			}));
	}
	if (typeof raw === 'object') {
		return Object.entries(raw as Record<string, unknown>).map(([name, meta]) => ({
			name,
			description: typeof (meta as { description?: unknown })?.description === 'string'
				? (meta as { description: string }).description
				: undefined,
			required: is_required(meta),
			type: typeof (meta as { type?: unknown })?.type === 'string' ? (meta as { type: string }).type : undefined,
			label: typeof (meta as { label?: unknown })?.label === 'string' ? (meta as { label: string }).label : undefined,
			help: typeof (meta as { help?: unknown })?.help === 'string' ? (meta as { help: string }).help : undefined,
			...spec_extras(meta),
		}));
	}
	return [];
}

/**
 * Start a run of a team in the realm it's installed in. Opened only from inside a realm (the team's Run…, the realm's
 * Teams, a run's Run again): picking a realm is Install's job, so there's no realm picker here.
 */
export function Run_in_realm_dialog({
	scope,
	slug,
	realm: realm_prop,
	prefill_from: prefill_given,
	schedule = null,
	on_close,
}: {
	scope: string;
	slug: string;
	/**
	 * The realm the run starts in. `org_id` is the realm's own org: the channel picker searches that org (the org
	 * selected in CliqHub may be another one).
	 */
	realm: { id: string; slug: string; name: string; org_id?: string | null };
	/**
	 * When set, seed the form with the given inputs — used by
	 * "Run again" on the run detail page to copy a prior run's
	 * inputs into a fresh form the user can tweak before submit.
	 * `null`/undefined = blank form (original behaviour).
	 */
	prefill_from?: Run_prefill | null;
	/**
	 * Schedule mode (PLAN-scheduled-runs.md): the same team inputs, plus a name and a "when"; saving creates the
	 * schedule (or, with `existing`, updates it) instead of starting a run.
	 */
	schedule?: { existing?: Schedule | null; on_saved?: (s: Schedule) => void } | null;
	on_close: () => void;
}) {
	const existing = schedule?.existing ?? null;
	const prefill_prop = prefill_given ?? (existing ? { inputs: existing.inputs } : null);
	const [sched_name, set_sched_name] = useState(existing?.name ?? '');
	const [when, set_when] = useState<When>(() => (existing ? from_cron(existing.cron) : { kind: 'weekdays', time: '09:00' }));
	const [timezone, set_timezone] = useState(existing?.timezone ?? local_timezone());
	const [allow_overlap, set_allow_overlap] = useState(existing ? existing.overlap === 'allow' : false);
	const auth_fetch = useOrgFetch();
	// Callers rebuild these objects on every render (and pages re-render on each background
	// refresh): key them on their values, or the form reloads and loses what was typed.
	const realm = useMemo(
		() => ({ id: realm_prop.id, slug: realm_prop.slug, name: realm_prop.name, org_id: realm_prop.org_id ?? null }),
		[realm_prop.id, realm_prop.slug, realm_prop.name, realm_prop.org_id], // eslint-disable-line react-hooks/exhaustive-deps
	);
	const prefill_key = JSON.stringify(prefill_prop ?? null);
	const prefill_from = useMemo(() => prefill_prop ?? null, [prefill_key]); // eslint-disable-line react-hooks/exhaustive-deps
	const [inputs_spec, set_inputs_spec] = useState<Input_spec[]>([]);
	const [input_values, set_input_values] = useState<Record<string, string>>({});
	const [loading_inputs, set_loading_inputs] = useState(true);
	const [run_name, set_run_name] = useState(prefill_from?.run_name ?? '');
	const [workspace_path, set_workspace_path] = useState(prefill_from?.workspace_path ?? '');
	const [extra_inputs_text, set_extra_inputs_text] = useState('');
	const [submitting, set_submitting] = useState(false);
	const [error, set_error] = useState<string | null>(null);
	/** The catalog team (from its detail): runs start by this id (PLAN-team-bundle S4.3). */
	const [team_id, set_team_id] = useState<string | null>(null);

	const team_label = `@${scope}/${slug}`;

	const load_inputs = useCallback(async () => {
		set_loading_inputs(true);
		try {
			const res = await auth_fetch('/v1/teams/get_by_id', {
				method: 'POST',
				body: JSON.stringify({ scope, name: slug }),
			});
			const data = await res.json() as { ok?: boolean; data?: { id?: string; inputs?: unknown }; inputs?: unknown };
			/** The Hub wraps the detail DTO under `data` (BFF) or at the top level. */
			const raw_inputs = data.data?.inputs ?? data.inputs;
			set_team_id(data.ok ? data.data?.id ?? null : null);
			const spec = data.ok ? normalize_inputs(raw_inputs) : [];
			set_inputs_spec(spec);
			// Seed the field values. When a prefill is present, apply
			// declared-key values now — undeclared keys go into the
			// extras textarea (see split_prefill_by_spec) so the round
			// trip through submit is stable. Without prefill, all
			// fields start blank as before.
			// Values already typed survive a re-read; a prefill fills only what is still empty.
			if (prefill_from) {
				const { declared, extras_text } = split_prefill_by_spec(prefill_from, spec);
				set_input_values((prev) => Object.fromEntries(spec.map((s) => [s.name, prev[s.name] || declared[s.name] || ''])));
				if (extras_text) set_extra_inputs_text((prev) => prev || extras_text);
				return;
			}
			set_input_values((prev) => Object.fromEntries(spec.map((s) => [s.name, prev[s.name] ?? ''])));
		} catch {
			set_inputs_spec([]);
		} finally {
			set_loading_inputs(false);
		}
	}, [auth_fetch, scope, slug, prefill_from]);

	useEffect(() => { void load_inputs(); }, [load_inputs]);

	/** An input's value as sent; a checkbox never touched sends what it shows (the team's default, else false). */
	const value_of = (s: Input_spec) => {
		const v = (input_values[s.name] ?? '').trim();
		if (s.type === 'boolean' && !v) return s.default === true || s.default === 'true' ? 'true' : 'false';
		return v;
	};

	async function submit() {
		set_submitting(true);
		set_error(null);
		try {
			/** Block submission when any required input is blank. */
			const missing = inputs_spec
				.filter((s) => {
					if (!s.required) return false;
					const val = value_of(s);
					/** Channel inputs are comma-separated — empty after split = missing. */
					if (s.type === 'channel') {
						return val.split(',').map((v) => v.trim()).filter(Boolean).length === 0;
					}
					return !val;
				})
				.map((s) => s.name);
			if (missing.length > 0) {
				set_error(`Required input${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}`);
				set_submitting(false);
				return;
			}

			/** Build the declared inputs, converting channel values to arrays. */
			const declared: Record<string, unknown> = {};
			for (const spec of inputs_spec) {
				const val = value_of(spec);
				if (!val) continue;
				declared[spec.name] = typed_value(spec, val);
			}
			const extras = parse_run_inputs_text(extra_inputs_text);
			const inputs = { ...declared, ...extras };
			if (!team_id) {
				set_error(`Couldn't load ${team_label} from CliqHub; reopen the dialog to try again.`);
				set_submitting(false);
				return;
			}
			if (schedule) {
				await save_schedule(inputs);
				return;
			}
			const payload: Record<string, unknown> = { team_id, inputs };
			if (run_name.trim()) payload.run_name = run_name.trim();
			if (workspace_path.trim()) payload.workspace_path = workspace_path.trim();

			const res = await auth_fetch('/v1/runs/enqueue', {
				method: 'POST',
				body: JSON.stringify({
					realm_id: realm.id,
					payload,
				}),
			});
			const data = await res.json() as {
				ok?: boolean;
				error?: { message?: string; code?: string };
			};
			if (!data.ok) {
				set_error(api_error_message(data));
				return;
			}
			const item = hub_payload<{ item?: { status?: string; error?: string | null; run_id?: string | null } }>(data)?.item;
			if (item?.status === 'failed') {
				set_error(item.error?.trim() || 'Run failed to start on any daemon');
				return;
			}
			if (item?.status === 'queued' || item?.status === 'offered') {
				set_error(
					'Run was queued but no daemon claimed it — check that a daemon is online in this realm',
				);
				return;
			}
			on_close();
		} catch {
			set_error('Failed to start run');
		} finally {
			set_submitting(false);
		}
	}

	/** Creates the schedule (or updates `existing`) with these inputs. */
	async function save_schedule(inputs: Record<string, unknown>) {
		if (!sched_name.trim()) { set_error('Give the schedule a name.'); return; }
		const common = { name: sched_name.trim(), inputs, cron: to_cron(when), timezone, overlap: allow_overlap ? 'allow' : 'skip' };
		const res = await auth_fetch(existing ? '/v1/schedules/update' : '/v1/schedules/create', {
			method: 'POST',
			body: JSON.stringify(existing ? { schedule_id: existing.schedule_id, ...common } : { realm_id: realm.id, team_id, ...common }),
		});
		const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: { message?: string } };
		if (!data.ok) { set_error(api_error_message(data)); return; }
		const saved = hub_payload<Schedule>(data);
		if (saved) schedule?.on_saved?.(saved);
		on_close();
	}

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={schedule ? `Schedule ${team_label} in a realm` : `Run ${team_label} in a realm`}
			className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/50 p-0 sm:items-center sm:p-6"
			onClick={(e) => {
				if (e.target === e.currentTarget) on_close();
			}}
		>
			<div className="flex h-full w-full flex-col overflow-hidden bg-white text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100 sm:h-auto sm:max-h-[calc(100vh-4rem)] sm:w-full sm:max-w-2xl sm:rounded-2xl sm:border sm:border-slate-200 sm:dark:border-slate-700">
				<header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
					<div className="min-w-0">
						<p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300" data-testid="run-in-realm-banner">
							{schedule ? (existing ? 'Edit schedule in realm' : 'Schedule in realm') : 'Run in realm'}: <span className="normal-case">{realm.name || realm.slug}</span>
						</p>
						<p className="mt-0.5 truncate font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
							{team_label}
						</p>
						{prefill_from && !existing ? (
							<p
								data-testid="prefill-source-hint"
								className="mt-2 inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200"
							>
								Inputs prefilled
								{prefill_from.source_run_id
									? <> from run <span className="font-mono">{prefill_from.source_run_id.slice(0, 8)}</span></>
									: null}
								{schedule ? '— tweak before saving.' : '— tweak before starting.'}
							</p>
						) : null}
					</div>
					<button
						type="button"
						onClick={on_close}
						className="text-xs font-semibold text-slate-400 hover:text-slate-700"
					>
						Close
					</button>
				</header>

				<div className="flex-1 overflow-y-auto px-5 py-4">
						<div className="grid gap-4">
							{schedule ? (
								<>
									<label className="block">
										<span className="text-[10px] font-semibold uppercase text-slate-400">Schedule name</span>
										<input
											type="text"
											aria-label="Schedule name"
											value={sched_name}
											onChange={(e) => set_sched_name(e.target.value)}
											placeholder="Nightly parse"
											className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
										/>
									</label>
									<Schedule_when_fields when={when} timezone={timezone} on_when={set_when} on_timezone={set_timezone} />
									<label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200">
										<input type="checkbox" checked={allow_overlap} onChange={(e) => set_allow_overlap(e.target.checked)} className="mt-0.5" />
										<span>Start a run even if the last one is still running</span>
									</label>
									<p className="text-[11px] text-slate-500">Runs start as {existing ? 'the schedule’s owner' : 'you'}, in this realm, on an online daemon that has the team. With no daemon online, a time waits up to 10 minutes, then is missed.</p>
								</>
							) : (
							<div className="grid gap-4 sm:grid-cols-2">
								<label className="block">
									<span className="text-[10px] font-semibold uppercase text-slate-400">
										Run name <span className="font-normal normal-case">(optional)</span>
									</span>
									<input
										type="text"
										value={run_name}
										onChange={(e) => set_run_name(e.target.value)}
										placeholder="Leave blank to auto-generate"
										className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
									/>
								</label>
								<label className="block">
									<span className="text-[10px] font-semibold uppercase text-slate-400">
										Workspace path <span className="font-normal normal-case">(optional)</span>
									</span>
									<input
										type="text"
										value={workspace_path}
										onChange={(e) => set_workspace_path(e.target.value)}
										placeholder="/path/on/daemon"
										className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
									/>
								</label>
							</div>
							)}

							<div>
								<p className="text-[10px] font-semibold uppercase text-slate-400">Team inputs</p>
								{loading_inputs ? (
									<p className="mt-1 text-xs text-slate-400">Loading declared inputs…</p>
								) : inputs_spec.length === 0 ? (
									<p className="mt-1 text-[11px] text-slate-500">
										No declared inputs. Use Extras below if needed.
									</p>
								) : (
									<div className="mt-2 grid gap-3">
										{inputs_spec.map((spec) => {
											const multiline = is_multiline_input(spec);
											const display_label = spec.label || spec.name;
											const help_text = spec.help || spec.description;

											/** Channel inputs use the searchable picker. */
											if (spec.type === 'channel') {
												const selected_arr = (input_values[spec.name] ?? '')
													.split(',').map((s) => s.trim()).filter(Boolean);
												return (
													<div key={spec.name} className="block">
														<span className="block font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
															{display_label}
															<Required_mark required={spec.required} />
														</span>
														{help_text ? (
															<span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
																{help_text}
															</span>
														) : null}
														<ChannelUserPicker
															selected={selected_arr}
															on_change={(next) => set_input_values((prev) => ({
																...prev,
																[spec.name]: next.join(','),
															}))}
															placeholder="Search channels…"
															class_name="mt-1"
															realm_id={realm.id}
															org_id={realm.org_id ?? undefined}
														/>
													</div>
												);
											}

											const set_value = (v: string) => set_input_values((prev) => ({ ...prev, [spec.name]: v }));

											/** A boolean is a checkbox (sent as true / false); it starts as the team's default. */
											if (spec.type === 'boolean') {
												const raw = input_values[spec.name];
												const on = raw === undefined || raw === '' ? spec.default === true || spec.default === 'true' : raw === 'true';
												return (
													<label key={spec.name} className="flex items-start gap-2" data-testid={`input-${spec.name}`}>
														<input type="checkbox" checked={on} onChange={(e) => set_value(e.target.checked ? 'true' : 'false')} className="mt-0.5" />
														<span>
															<span className="block font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">{display_label}</span>
															{help_text ? <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{help_text}</span> : null}
														</span>
													</label>
												);
											}

											/** A select is a dropdown of its choices. */
											if (spec.type === 'select' && spec.choices?.length) {
												return (
													<label key={spec.name} className="block">
														<span className="block font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
															{display_label}
															<Required_mark required={spec.required} />
														</span>
														{help_text ? <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{help_text}</span> : null}
														<select
															value={input_values[spec.name] ?? (typeof spec.default === 'string' ? spec.default : '')}
															onChange={(e) => set_value(e.target.value)}
															className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
														>
															<option value="">{spec.required ? 'Choose…' : '(team default)'}</option>
															{spec.choices.map((c) => <option key={c} value={c}>{c}</option>)}
														</select>
													</label>
												);
											}

											return (
												<label key={spec.name} className="block">
													<span className="block font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
														{display_label}
														<Required_mark required={spec.required} />
													</span>
													{help_text ? (
														<span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
															{help_text}
														</span>
													) : null}
													{multiline ? (
														<textarea
															rows={4}
															value={input_values[spec.name] ?? ''}
															placeholder={default_hint(spec)}
															onChange={(e) => set_input_values((prev) => ({
																...prev,
																[spec.name]: e.target.value,
															}))}
															className="mt-1 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
														/>
													) : (
														<input
															type={spec.type === 'number' ? 'number' : 'text'}
															value={input_values[spec.name] ?? ''}
															placeholder={default_hint(spec)}
															onChange={(e) => set_input_values((prev) => ({
																...prev,
																[spec.name]: e.target.value,
															}))}
															className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
														/>
													)}
												</label>
											);
										})}
									</div>
								)}
							</div>

							<label className="block">
								<span className="text-[10px] font-semibold uppercase text-slate-400">
									Extras <span className="font-normal normal-case">(key=value per line)</span>
								</span>
								<textarea
									rows={3}
									value={extra_inputs_text}
									onChange={(e) => set_extra_inputs_text(e.target.value)}
									placeholder={'claim_id=CLM-1042\nregion=us-west'}
									className="mt-1 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
								/>
							</label>

						</div>
				</div>
				{/* By the buttons, so it's seen whatever the form's scroll. */}
				{error ? (
					<p role="alert" className="mx-5 mb-1 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
						{error}
					</p>
				) : null}

				<footer className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
						<button
							type="button"
							onClick={on_close}
							className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800"
						>
							Cancel
						</button>
						<button
							type="button"
							disabled={
								submitting
								|| loading_inputs
								|| inputs_spec.some((s) => {
									if (!s.required) return false;
									const val = value_of(s);
									if (s.type === 'channel') return val.split(',').map((v) => v.trim()).filter(Boolean).length === 0;
									return !val;
								})
							}
							onClick={() => void submit()}
							className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
						>
							{schedule ? (submitting ? 'Saving…' : existing ? 'Save schedule' : 'Create schedule') : submitting ? 'Starting…' : 'Start run'}
						</button>
				</footer>
			</div>
		</div>
	);
}
