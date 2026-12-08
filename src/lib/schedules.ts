/**
 * Scheduled runs (PLAN-scheduled-runs.md): what Core's `schedules/*` return, and the "when" of a schedule — presets to
 * and from cron, in words, and its next times (cron-parser, as Core uses; Core checks again on save).
 */
import { CronExpressionParser } from 'cron-parser';

export type Schedule_result = 'started' | 'skipped' | 'missed' | 'paused';

export interface Schedule {
	schedule_id: string;
	realm_id: string;
	name: string;
	team_id: string;
	inputs: Record<string, unknown>;
	cron: string;
	timezone: string;
	owner_id: string;
	enabled: boolean;
	paused_reason: string | null;
	overlap: 'skip' | 'allow';
	next_run_at: number | null;
	waiting_since: number | null;
	last_fired_at: number | null;
	last_result: Schedule_result | null;
	last_reason: string | null;
	last_run_id: string | null;
	owner: { id: string; username: string | null; display_name: string | null } | null;
	team: { scope: string | null; name: string } | null;
}

export interface Schedule_detail extends Schedule {
	fires: Array<{ at: number; result: Schedule_result; reason: string | null; run_id: string | null }>;
	upcoming: number[];
}

/** A schedule's "when", as the form edits it. `time` is `HH:MM`. */
export type When =
	| { kind: 'hourly'; minute: number }
	| { kind: 'daily'; time: string }
	| { kind: 'weekdays'; time: string }
	| { kind: 'weekly'; day: number; time: string }
	| { kind: 'cron'; cron: string };

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');
function hm(time: string): [number, number] {
	const [h, m] = time.split(':').map((x) => parseInt(x, 10));
	return [Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0];
}

/** The cron (5 fields) for a "when". */
export function to_cron(w: When): string {
	if (w.kind === 'cron') return w.cron.trim();
	if (w.kind === 'hourly') return `${w.minute} * * * *`;
	const [h, m] = hm(w.time);
	if (w.kind === 'daily') return `${m} ${h} * * *`;
	if (w.kind === 'weekdays') return `${m} ${h} * * 1-5`;
	return `${m} ${h} * * ${w.day}`;
}

/** The preset a cron is, else `cron` (advanced). */
export function from_cron(cron: string): When {
	const f = cron.trim().split(/\s+/);
	const num = (s: string, max: number) => (/^\d+$/.test(s) && Number(s) <= max ? Number(s) : null);
	if (f.length === 5 && f[2] === '*' && f[3] === '*') {
		const m = num(f[0], 59);
		const h = num(f[1], 23);
		if (m !== null && f[1] === '*' && f[4] === '*') return { kind: 'hourly', minute: m };
		if (m !== null && h !== null) {
			const time = `${pad(h)}:${pad(m)}`;
			if (f[4] === '*') return { kind: 'daily', time };
			if (f[4] === '1-5') return { kind: 'weekdays', time };
			const d = num(f[4], 7);
			if (d !== null) return { kind: 'weekly', day: d % 7, time };
		}
	}
	return { kind: 'cron', cron: cron.trim() };
}

/** "Los Angeles" from `America/Los_Angeles`. */
export function tz_label(tz: string): string {
	return (tz.split('/').pop() ?? tz).replace(/_/g, ' ');
}

/** "Weekdays at 09:00 (Los Angeles)"; an advanced cron is shown as itself. */
export function describe_when(cron: string, tz: string): string {
	const w = from_cron(cron);
	const where = ` (${tz_label(tz)})`;
	if (w.kind === 'hourly') return `Every hour at :${pad(w.minute)}${where}`;
	if (w.kind === 'daily') return `Every day at ${w.time}${where}`;
	if (w.kind === 'weekdays') return `Weekdays at ${w.time}${where}`;
	if (w.kind === 'weekly') return `${DAYS[w.day]}s at ${w.time}${where}`;
	const every = /^\*\/(\d+) \* \* \* \*$/.exec(w.cron);
	if (every) return `Every ${every[1]} minutes${where}`;
	return `${w.cron}${where}`;
}

/** The next `count` times (ms), or the reason there are none (an invalid cron or timezone). */
export function next_times(cron: string, tz: string, count = 5, after = Date.now()): { times: number[]; error: string | null } {
	if (cron.trim().split(/\s+/).length !== 5) return { times: [], error: 'A cron has five fields: minute hour day month weekday.' };
	try {
		const it = CronExpressionParser.parse(cron.trim(), { tz, currentDate: new Date(after) });
		const times: number[] = [];
		while (times.length < count && it.hasNext()) times.push(it.next().toDate().getTime());
		return times.length ? { times, error: null } : { times, error: 'This never runs.' };
	} catch (e) {
		return { times: [], error: e instanceof Error ? e.message : 'Not a valid cron.' };
	}
}

/** "Mon, Dec 8, 09:00" in the schedule's timezone. */
export function format_in_tz(at: number, tz: string): string {
	try {
		return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(at));
	} catch {
		return new Date(at).toLocaleString();
	}
}

/** The browser's timezone (a new schedule's default). */
export function local_timezone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	} catch {
		return 'UTC';
	}
}

/** Every IANA timezone the browser knows (falls back to a short list). */
export function timezones(): string[] {
	const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
	try {
		const all = intl.supportedValuesOf?.('timeZone');
		if (all?.length) return all.includes('UTC') ? all : ['UTC', ...all];
	} catch { /* older browsers: the short list below */ }
	return ['UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'Europe/London', 'Europe/Berlin', 'Asia/Jerusalem', 'Asia/Tokyo'];
}

/** How a last result reads, and its color. */
export const RESULT: Record<Schedule_result, { label: string; color: string }> = {
	started: { label: 'Started', color: 'var(--g-ok)' },
	skipped: { label: 'Skipped', color: 'var(--g-ink-3)' },
	missed: { label: 'Missed', color: 'var(--g-warn)' },
	paused: { label: 'Paused', color: 'var(--g-bad)' },
};
