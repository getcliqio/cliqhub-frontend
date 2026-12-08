/**
 * A schedule's "when" (PLAN-scheduled-runs.md): a preset — every hour, every day, weekdays, every week — or an
 * advanced cron, a timezone, and its next five times. Core checks it again on save (no faster than every 5 minutes).
 */
import { useMemo } from 'react';
import { DAYS, format_in_tz, next_times, timezones, to_cron, type When } from '@/lib/schedules';

const FIELD = 'mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const LABEL = 'text-[10px] font-semibold uppercase text-slate-400';

const KINDS: Array<{ id: When['kind']; label: string }> = [
	{ id: 'hourly', label: 'Every hour' },
	{ id: 'daily', label: 'Every day' },
	{ id: 'weekdays', label: 'Weekdays' },
	{ id: 'weekly', label: 'Every week' },
	{ id: 'cron', label: 'Advanced (cron)' },
];

/** The "when" a preset switch starts from, keeping the time already picked. */
function switch_kind(w: When, kind: When['kind']): When {
	const time = 'time' in w ? w.time : '09:00';
	if (kind === 'hourly') return { kind, minute: 0 };
	if (kind === 'weekly') return { kind, day: 1, time };
	if (kind === 'cron') return { kind, cron: to_cron(w) };
	return { kind, time };
}

export function Schedule_when_fields({ when, timezone, on_when, on_timezone }: {
	when: When; timezone: string; on_when: (w: When) => void; on_timezone: (tz: string) => void;
}) {
	const zones = useMemo(() => timezones(), []);
	const cron = to_cron(when);
	const next = useMemo(() => next_times(cron, timezone), [cron, timezone]);
	return (
		<div className="grid gap-3" data-testid="schedule-when">
			<div className="grid gap-3 sm:grid-cols-2">
				<label className="block">
					<span className={LABEL}>Repeat</span>
					<select aria-label="Repeat" value={when.kind} onChange={(e) => on_when(switch_kind(when, e.target.value as When['kind']))} className={FIELD}>
						{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
					</select>
				</label>
				<label className="block">
					<span className={LABEL}>Timezone</span>
					<select aria-label="Timezone" value={timezone} onChange={(e) => on_timezone(e.target.value)} className={FIELD}>
						{(zones.includes(timezone) ? zones : [timezone, ...zones]).map((z) => <option key={z} value={z}>{z}</option>)}
					</select>
				</label>
			</div>
			<div className="flex flex-wrap gap-3">
				{when.kind === 'hourly' ? (
					<label className="block">
						<span className={LABEL}>At minute</span>
						<input aria-label="At minute" type="number" min={0} max={59} value={when.minute} onChange={(e) => on_when({ kind: 'hourly', minute: Math.min(59, Math.max(0, parseInt(e.target.value, 10) || 0)) })} className={`${FIELD} w-24`} />
					</label>
				) : null}
				{when.kind === 'weekly' ? (
					<label className="block">
						<span className={LABEL}>On</span>
						<select aria-label="Day" value={when.day} onChange={(e) => on_when({ ...when, day: Number(e.target.value) })} className={FIELD}>
							{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
						</select>
					</label>
				) : null}
				{when.kind === 'daily' || when.kind === 'weekdays' || when.kind === 'weekly' ? (
					<label className="block">
						<span className={LABEL}>At</span>
						<input aria-label="At" type="time" value={when.time} onChange={(e) => on_when({ ...when, time: e.target.value || '09:00' })} className={FIELD} />
					</label>
				) : null}
				{when.kind === 'cron' ? (
					<label className="block flex-1">
						<span className={LABEL}>Cron <span className="font-normal normal-case">(minute hour day month weekday)</span></span>
						<input aria-label="Cron" value={when.cron} onChange={(e) => on_when({ kind: 'cron', cron: e.target.value })} placeholder="0 9 * * 1-5" className={`${FIELD} font-mono`} />
					</label>
				) : null}
			</div>
			<div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
				<p className={LABEL}>Next runs</p>
				{next.error ? (
					<p role="alert" className="mt-1 text-xs text-red-700">{next.error}</p>
				) : (
					<ul className="mt-1 grid gap-0.5 font-mono text-xs text-slate-700 dark:text-slate-200" aria-label="Next runs">
						{next.times.map((t) => <li key={t}>{format_in_tz(t, timezone)}</li>)}
					</ul>
				)}
				<p className="mt-1 text-[11px] text-slate-500">At most every 5 minutes. Times are in {timezone}; daylight saving is followed.</p>
			</div>
		</div>
	);
}
