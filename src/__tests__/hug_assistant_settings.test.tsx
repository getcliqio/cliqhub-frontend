/**
 * Org settings › Hug Assistant (PLAN-cliq-hug-assistant.md step 2): the switch, the provider and model, the assistant's
 * own key (write-only), saved with orgs/update { hug_assistant }.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const auth = { user: { id: 'u1', username: 'ann', display_name: 'Ann', email: 'a@x.com', role: 'user' as const, preferences: {} }, scopes: [], loading: false, logout: vi.fn(), refresh: vi.fn(async () => {}), acting_as: null, stop_act_as: vi.fn() };
const stable_fetch = (url: string, init?: RequestInit) => fetch(url, init);
vi.mock('@/lib/auth_context', () => ({ useAuth: () => auth, useAuthFetch: () => stable_fetch }));

import { Hug_assistant_panel } from '@/components/graphite/g_hug_assistant';
import type { Hug_assistant_setting } from '@/lib/admin';

const ORG = '11111111-2222-3333-4444-555555555555';
const OFF: Hug_assistant_setting = { enabled: false, provider: 'anthropic', model: 'claude-opus-5-5', key_set: false };

function route_fetch() {
	const calls: Array<Record<string, unknown>> = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
		calls.push(JSON.parse(String(init?.body ?? '{}')));
		return new Response(JSON.stringify({ ok: true, data: { updated: true } }));
	});
	return calls;
}
const panel = (setting: Hug_assistant_setting | null, can_manage = true, reload = vi.fn(async () => {})) =>
	render(<Hug_assistant_panel org_id={ORG} setting={setting} can_manage={can_manage} reload={reload} />);

afterEach(() => vi.restoreAllMocks());

describe('Org settings › Hug Assistant', () => {
	it('off by default with Claude; the switch turns it on; on without a key says Hugs won’t offer it yet', async () => {
		const calls = route_fetch();
		const reload = vi.fn(async () => {});
		const first = panel(null, true, reload);
		const sw = screen.getByRole('switch', { name: 'Offer the Hug Assistant' });
		expect(sw).toHaveAttribute('aria-checked', 'false');
		expect(screen.getByLabelText('Provider')).toHaveValue('anthropic');
		expect(screen.getByLabelText('Model')).toHaveValue('claude-opus-5-5');
		fireEvent.click(sw);
		await waitFor(() => expect(calls[0]).toEqual({ org_id: ORG, hug_assistant: { enabled: true } }));
		expect(reload).toHaveBeenCalled();
		first.unmount();
		panel({ ...OFF, enabled: true });
		expect(screen.getByTestId('hug-assistant-no-key')).toHaveTextContent('until a key is set');
	});

	it('the key is write-only: saved once, never shown; replace or remove it', async () => {
		const calls = route_fetch();
		const first = panel(OFF);
		fireEvent.change(screen.getByLabelText('API key'), { target: { value: '  sk-ant-new  ' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(calls[0]).toEqual({ org_id: ORG, hug_assistant: { api_key: 'sk-ant-new' } }));
		await waitFor(() => expect(screen.getByLabelText('API key')).toHaveValue(''));
		first.unmount();
		panel({ ...OFF, enabled: true, key_set: true });
		expect(screen.getByTestId('hug-assistant-key-state')).toHaveTextContent('A key is set. It’s never shown again.');
		expect(screen.getByLabelText('API key')).toHaveValue('');
		fireEvent.click(screen.getByRole('button', { name: 'Remove key' }));
		await waitFor(() => expect(calls.at(-1)).toEqual({ org_id: ORG, hug_assistant: { api_key: null } }));
	});

	it('OpenAI or Gemini need a model named, and their own key', async () => {
		const calls = route_fetch();
		panel({ ...OFF, key_set: true });
		fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } });
		expect(screen.getByLabelText('Model')).toHaveValue('');
		expect(screen.getByTestId('hug-assistant-key-state')).toHaveTextContent('A new provider needs its own key.');
		expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
		fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-test' } });
		fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-openai' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(calls[0]).toEqual({ org_id: ORG, hug_assistant: { provider: 'openai', model: 'gpt-test', api_key: 'sk-openai' } }));
	});

	it('read-only for people who don’t manage the org', () => {
		route_fetch();
		panel({ ...OFF, enabled: true, key_set: true }, false);
		expect(screen.getByRole('switch', { name: 'Offer the Hug Assistant' })).toBeDisabled();
		expect(screen.getByLabelText('API key')).toBeDisabled();
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
	});
});
