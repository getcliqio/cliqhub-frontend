/**
 * Scheduled runs (PLAN-scheduled-runs.md): presets ↔ cron, the "when" in words, next times across daylight saving,
 * and the run dialog in schedule mode (create sends the team's inputs and the "when"; edit updates; Core's errors
 * show).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe_when, from_cron, next_times, to_cron, type Schedule } from '@/lib/schedules';

const auth_fetch = vi.fn();
vi.mock('@/lib/org_context', () => ({
	useOrgFetch: () => auth_fetch,
	useOrg: () => ({ current_org: { id: 'org-acme', slug: 'acme' }, current_id: 'org-acme', orgs: [], is_multi_org: false, is_personal: false, loading: false, switch_org: vi.fn() }),
}));

import { Run_in_realm_dialog } from '@/components/run_in_realm_dialog';

const TEAM_ID = '3f6c2a8e-6b1d-4c1e-9a57-0d2f4b8e91c4';
const REALM = { id: 'realm-1', slug: 'acme-prod', name: 'Acme Prod' };
const team = () => ({ json: async () => ({ ok: true, data: { id: TEAM_ID, inputs: [{ name: 'claim_id', required: true }] } }) });
const body_of = (call: unknown[]) => JSON.parse(String((call[1] as { body: string }).body));

describe('schedule times', () => {
	it('presets round-trip through cron; anything else is advanced', () => {
		for (const w of [{ kind: 'hourly', minute: 15 }, { kind: 'daily', time: '06:30' }, { kind: 'weekdays', time: '09:00' }, { kind: 'weekly', day: 3, time: '17:45' }] as const) {
			expect(from_cron(to_cron(w))).toEqual(w);
		}
		expect(to_cron({ kind: 'weekdays', time: '09:00' })).toBe('0 9 * * 1-5');
		expect(from_cron('*/15 9-17 * * *')).toEqual({ kind: 'cron', cron: '*/15 9-17 * * *' });
		expect(from_cron('0 9 1 * *').kind).toBe('cron');
	});

	it('reads in words, with the place', () => {
		expect(describe_when('0 9 * * 1-5', 'America/Los_Angeles')).toBe('Weekdays at 09:00 (Los Angeles)');
		expect(describe_when('5 * * * *', 'UTC')).toBe('Every hour at :05 (UTC)');
		expect(describe_when('0 18 * * 5', 'Europe/London')).toBe('Fridays at 18:00 (London)');
		expect(describe_when('*/30 * * * *', 'UTC')).toBe('Every 30 minutes (UTC)');
		expect(describe_when('0 9 1 * *', 'UTC')).toBe('0 9 1 * * (UTC)');
	});

	it('next times follow the timezone across the end of daylight saving', () => {
		const { times, error } = next_times('0 9 * * *', 'America/Los_Angeles', 3, Date.UTC(2026, 9, 31, 12));
		expect(error).toBeNull();
		expect(times.map((t) => new Date(t).toISOString())).toEqual(['2026-10-31T16:00:00.000Z', '2026-11-01T17:00:00.000Z', '2026-11-02T17:00:00.000Z']);
		expect(next_times('0 9 * *', 'UTC').error).toMatch(/five fields/);
		expect(next_times('0 25 * * *', 'UTC').error).toBeTruthy();
	});
});

describe('Run_in_realm_dialog — schedule mode', () => {
	beforeEach(() => auth_fetch.mockReset());

	it('create: name, the team’s inputs and the "when" go to schedules/create; no run starts', async () => {
		const on_saved = vi.fn();
		const on_close = vi.fn();
		auth_fetch.mockResolvedValueOnce(team());
		render(<MemoryRouter><Run_in_realm_dialog scope="acme" slug="parser" realm={REALM} schedule={{ on_saved }} on_close={on_close} /></MemoryRouter>);
		await screen.findByText('claim_id');
		expect(screen.getByRole('dialog', { name: 'Schedule @acme/parser in a realm' })).toBeTruthy();
		expect(screen.queryByPlaceholderText('/path/on/daemon')).toBeNull();
		expect(screen.getByRole('list', { name: 'Next runs' }).querySelectorAll('li')).toHaveLength(5);

		expect((screen.getByRole('checkbox', { name: /Start a run even if/ }) as HTMLInputElement).checked).toBe(false);
		fireEvent.change(screen.getByLabelText('Schedule name'), { target: { value: 'Nightly parse' } });
		fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'daily' } });
		fireEvent.change(screen.getByLabelText('At'), { target: { value: '02:15' } });
		fireEvent.change(screen.getByLabelText('Timezone'), { target: { value: 'UTC' } });
		fireEvent.change(screen.getByText('claim_id').closest('label')!.querySelector('input')!, { target: { value: 'CLM-1' } });
		auth_fetch.mockResolvedValueOnce({ json: async () => ({ ok: true, data: { schedule_id: 's1', name: 'Nightly parse' } }) });
		fireEvent.click(screen.getByRole('button', { name: 'Create schedule' }));

		await waitFor(() => expect(on_close).toHaveBeenCalled());
		const call = auth_fetch.mock.calls[1];
		expect(call[0]).toBe('/v1/schedules/create');
		expect(body_of(call)).toEqual({ realm_id: 'realm-1', team_id: TEAM_ID, name: 'Nightly parse', inputs: { claim_id: 'CLM-1' }, cron: '15 2 * * *', timezone: 'UTC', overlap: 'skip' });
		expect(on_saved).toHaveBeenCalledWith(expect.objectContaining({ schedule_id: 's1' }));
	});

	it('edit: prefilled from the schedule; saves to schedules/update; Core’s refusal shows', async () => {
		const existing = { schedule_id: 's9', name: 'Hourly', inputs: { claim_id: 'X-9' }, cron: '30 * * * *', timezone: 'UTC', overlap: 'allow' } as unknown as Schedule;
		auth_fetch.mockResolvedValueOnce(team());
		render(<MemoryRouter><Run_in_realm_dialog scope="acme" slug="parser" realm={REALM} schedule={{ existing }} on_close={vi.fn()} /></MemoryRouter>);
		await screen.findByText('claim_id');
		expect((screen.getByLabelText('Schedule name') as HTMLInputElement).value).toBe('Hourly');
		expect((screen.getByLabelText('At minute') as HTMLInputElement).value).toBe('30');
		await waitFor(() => expect(screen.getByText('claim_id').closest('label')!.querySelector('input')!.value).toBe('X-9'));
		expect((screen.getByRole('checkbox', { name: /Start a run even if/ }) as HTMLInputElement).checked).toBe(true);

		auth_fetch.mockResolvedValueOnce({ json: async () => ({ ok: false, error: { message: 'Only its owner or a realm admin may change this schedule' } }) });
		fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }));
		expect(await screen.findByText('Only its owner or a realm admin may change this schedule')).toBeTruthy();
		const call = auth_fetch.mock.calls[1];
		expect(call[0]).toBe('/v1/schedules/update');
		expect(body_of(call)).toMatchObject({ schedule_id: 's9', name: 'Hourly', cron: '30 * * * *', overlap: 'allow', inputs: { claim_id: 'X-9' } });
	});
});
