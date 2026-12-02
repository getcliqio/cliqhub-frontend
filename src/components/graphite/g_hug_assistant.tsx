/**
 * Org settings › Hug Assistant (PLAN-cliq-hug-assistant.md, step 2): whether run Hugs offer the Hug Assistant, the
 * model provider and model, and the assistant's own API key — separate from the agents' keys. The key is write-only:
 * the page only knows whether one is set. Saved with `orgs/update { hug_assistant }`.
 */
import { useState, type FormEvent } from 'react';
import { Banner } from '@/components/graphite/g_admin';
import { G_BTN, G_INPUT, G_PRIMARY, use_post } from '@/components/graphite/g_agents';
import { Switch } from '@/components/graphite/g_switch';
import type { Hug_assistant_setting } from '@/lib/admin';

const PROVIDERS: Array<[Hug_assistant_setting['provider'], string]> = [
	['anthropic', 'Claude (Anthropic)'],
	['openai', 'OpenAI'],
	['gemini', 'Gemini (Google)'],
];
const DEFAULT_MODEL = 'claude-opus-5-5';

type Msg = { tone: 'ok' | 'bad'; text: string } | null;

export function Hug_assistant_panel({ org_id, setting, can_manage, reload }: { org_id: string; setting: Hug_assistant_setting | null; can_manage: boolean; reload: () => Promise<void> }) {
	const post = use_post();
	const s = setting ?? { enabled: false, provider: 'anthropic' as const, model: DEFAULT_MODEL, key_set: false };
	const [provider, set_provider] = useState(s.provider);
	const [model, set_model] = useState(s.model);
	const [key, set_key] = useState('');
	const [busy, set_busy] = useState(false);
	const [msg, set_msg] = useState<Msg>(null);

	async function save(change: Record<string, unknown>, ok: string): Promise<boolean> {
		set_busy(true);
		const r = await post('/v1/orgs/update', { org_id, hug_assistant: change });
		set_busy(false);
		set_msg(r.ok ? { tone: 'ok', text: ok } : { tone: 'bad', text: r.error });
		if (r.ok) await reload();
		return r.ok;
	}

	const changed_provider = provider !== s.provider;
	const model_needed = provider !== 'anthropic' && !model.trim();
	const dirty = changed_provider || model.trim() !== s.model || Boolean(key.trim());
	async function submit(e: FormEvent) {
		e.preventDefault();
		const change: Record<string, unknown> = {};
		if (changed_provider) change.provider = provider;
		if (model.trim() !== s.model || changed_provider) change.model = model.trim() || (provider === 'anthropic' ? DEFAULT_MODEL : '');
		if (key.trim()) change.api_key = key.trim();
		if (await save(change, key.trim() ? 'Saved, with the new key.' : 'Saved.')) set_key('');
	}

	// A different provider needs its own key: the old one isn't kept.
	const key_set = s.key_set && !changed_provider;
	return (
		<div className="flex max-w-[620px] flex-col gap-4" data-testid="hug-assistant-settings">
			{msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
			<section className="flex items-start gap-3 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-4" aria-label="Hug Assistant">
				<div className="min-w-0 flex-1">
					<p className="text-[13.5px] font-semibold">Offer the Hug Assistant on run Hugs</p>
					<p className="mt-1 text-[12.5px] text-[var(--g-ink-3)]">
						The people a run’s Hug asks can ask cliq about the run before they decide — why a phase failed, what it changed. cliq answers on the
						daemon that ran it, from the run’s files, diff and logs, with this setting’s model and key. It only reads, only that run, and every
						conversation is recorded with the Hug.
					</p>
					{s.enabled && !s.key_set ? (
						<p className="mt-2 text-[12px] text-[var(--g-warn-text)]" data-testid="hug-assistant-no-key">Run Hugs won’t offer it until a key is set below.</p>
					) : null}
				</div>
				<Switch
					on={s.enabled}
					disabled={!can_manage || busy}
					label="Offer the Hug Assistant"
					title={can_manage ? undefined : 'Only owners and admins change this.'}
					on_change={(next) => void save({ enabled: next }, next ? 'The Hug Assistant is on.' : 'The Hug Assistant is off.')}
				/>
			</section>

			<form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 rounded-[10px] border border-[var(--g-line)] bg-[var(--g-panel)] p-4" aria-label="Model and key">
				<p className="text-[13.5px] font-semibold">Model and key</p>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">
					Provider
					<select aria-label="Provider" value={provider} disabled={!can_manage || busy} onChange={(e) => { const p = e.target.value as Hug_assistant_setting['provider']; set_provider(p); set_model(p === s.provider ? s.model : p === 'anthropic' ? DEFAULT_MODEL : ''); }} className={`${G_INPUT} w-[260px]`}>
						{PROVIDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
					</select>
				</label>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">
					Model
					<input aria-label="Model" value={model} disabled={!can_manage || busy} placeholder={provider === 'anthropic' ? DEFAULT_MODEL : 'The model to use (required)'} onChange={(e) => set_model(e.target.value)} className={`${G_INPUT} g-mono w-full`} />
				</label>
				<label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--g-ink-2)]">
					API key
					<input aria-label="API key" type="password" autoComplete="off" value={key} disabled={!can_manage || busy} placeholder={key_set ? 'A key is set — enter a new one to replace it' : 'The assistant’s own key for this provider'} onChange={(e) => set_key(e.target.value)} className={`${G_INPUT} g-mono w-full`} />
					<span className="text-[11.5px] text-[var(--g-ink-3)]" data-testid="hug-assistant-key-state">
						{key_set ? 'A key is set. It’s never shown again.' : changed_provider && s.key_set ? 'A new provider needs its own key.' : 'No key yet.'} Separate from your agents’ keys, so its use is its own.
					</span>
				</label>
				{can_manage ? (
					<div className="flex items-center gap-2">
						<button type="submit" disabled={busy || !dirty || model_needed} className={G_PRIMARY}>Save</button>
						{model_needed ? <span className="text-[12px] text-[var(--g-ink-3)]">Name the model.</span> : null}
						{s.key_set && !changed_provider ? (
							<button type="button" disabled={busy} onClick={() => void save({ api_key: null }, 'The key is removed.')} className={`${G_BTN} ml-auto`}>Remove key</button>
						) : null}
					</div>
				) : null}
			</form>
		</div>
	);
}
