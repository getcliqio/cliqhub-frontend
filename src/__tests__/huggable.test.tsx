/** Huggable channels (PLAN-gethugs-partner-notifications.md §R): a shared channel's editor is one list, people and
 * channels first and offered first as "(huggable)", and says — before the first external destination is added — that it
 * makes the channel not huggable. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('@/lib/auth_context', () => ({ useAuth: () => ({ user: null }), useAuthFetch: () => fetch }));

import { Destinations_editor } from '@/pages/notification_center_page';
import { hug_use_labels } from '@/lib/notification_center';

const PICKER = { org_id: 'o1', realm_id: 'r1', where: 'prod' };
const editor = (items: Array<{ type: string; label: string }>, hug?: { name: string; used_by: string[] }) =>
	render(<MemoryRouter><Destinations_editor items={items} where="prod" on_add={vi.fn(async () => null)} on_remove={vi.fn(async () => null)} picker={PICKER} hug={hug} /></MemoryRouter>);

describe('a shared channel’s destinations', () => {
	it('one list, people and channels on top; channels or people offered first, marked huggable', () => {
		editor([{ type: 'email', label: 'ops@x.com' }, { type: 'channel_ref', label: 'elan' }], { name: 'devops', used_by: [] });
		const list = within(screen.getByTestId('destinations')).getAllByRole('listitem').map((li) => li.textContent);
		expect(list[0]).toContain('elan');
		expect(list[1]).toContain('ops@x.com');
		expect(screen.getByLabelText('Add destination').querySelectorAll('optgroup')).toHaveLength(0);
		const options = [...screen.getByLabelText('Add destination').querySelectorAll('option')].map((o) => o.textContent);
		expect(options[1]).toMatch(/^Channels or people \(huggable\) — /);
		expect(options.filter((o) => o?.includes('(huggable)'))).toHaveLength(1);
	});

	it('picking an external destination for a huggable channel warns — naming the teams that ask it; once it has one, no more', () => {
		const { unmount } = editor([{ type: 'channel_ref', label: 'elan' }], { name: 'devops', used_by: ['@acme/kyc'] });
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'email' } });
		expect(screen.getByTestId('not-huggable-warning')).toHaveTextContent('Adding an email address makes devops not huggable: Hugs can’t ask it. Used for Hugs by @acme/kyc.');
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'channel_ref' } });
		expect(screen.queryByTestId('not-huggable-warning')).toBeNull();
		unmount();
		// Unused: still warned.
		const unused = editor([{ type: 'channel_ref', label: 'elan' }], { name: 'spare', used_by: [] });
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'webhook' } });
		expect(screen.getByTestId('not-huggable-warning')).toHaveTextContent('Adding a webhook makes spare not huggable: Hugs can’t ask it.');
		unused.unmount();
		editor([{ type: 'email', label: 'ops@x.com' }], { name: 'loud', used_by: [] });
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'webhook' } });
		expect(screen.queryByTestId('not-huggable-warning')).toBeNull();
	});

	it('a person’s own channel: one list, no Hug warnings (their email and Slack are how they are reached)', () => {
		render(<MemoryRouter><Destinations_editor items={[{ type: 'cliqhub', label: 'Your inbox' }]} where="you" on_add={vi.fn()} on_remove={vi.fn()} /></MemoryRouter>);
		expect(screen.queryByText(/\(huggable\)/)).toBeNull();
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'email' } });
		expect(screen.queryByTestId('not-huggable-warning')).toBeNull();
	});

	it('Hug uses read as team · phase (realm), once each', () => {
		expect(hug_use_labels([{ realm: 'prod', team: '@acme/kyc', phase: 'review' }, { realm: 'prod', team: '@acme/kyc', phase: 'review' }, { realm: 'dev', team: '@acme/kyc', phase: 'review' }]))
			.toEqual(['@acme/kyc · review (prod)', '@acme/kyc · review (dev)']);
	});
});
