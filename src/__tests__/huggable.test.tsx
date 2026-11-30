/** Huggable channels (PLAN-gethugs-partner-notifications.md §R): a shared channel's editor shows its people and channels
 * apart from its external destinations, and says — before the first external one is added — that it makes the channel
 * not huggable. */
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
	it('people and channels apart from external destinations, which say they make it not huggable', () => {
		editor([{ type: 'channel_ref', label: 'elan' }, { type: 'email', label: 'ops@x.com' }], { name: 'devops', used_by: [] });
		expect(within(screen.getByTestId('internal-destinations')).getByText('elan')).toBeInTheDocument();
		expect(within(screen.getByTestId('external-destinations')).getByText('ops@x.com')).toBeInTheDocument();
		expect(screen.getByTestId('external-destinations')).toHaveTextContent('A channel with external destinations can’t be used for Hugs.');
		const groups = screen.getByLabelText('Add destination').querySelectorAll('optgroup');
		expect([...groups].map((g) => g.label)).toEqual(['Destinations', 'External destinations (not huggable)']);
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
		expect(screen.queryByTestId('external-destinations')).toBeNull();
		fireEvent.change(screen.getByLabelText('Add destination'), { target: { value: 'email' } });
		expect(screen.queryByTestId('not-huggable-warning')).toBeNull();
	});

	it('Hug uses read as team · phase (realm), once each', () => {
		expect(hug_use_labels([{ realm: 'prod', team: '@acme/kyc', phase: 'review' }, { realm: 'prod', team: '@acme/kyc', phase: 'review' }, { realm: 'dev', team: '@acme/kyc', phase: 'review' }]))
			.toEqual(['@acme/kyc · review (prod)', '@acme/kyc · review (dev)']);
	});
});
