/**
 * The one nav marker: "needs your attention". An outlined warning triangle, never a count. `title` says what needs
 * you (tooltip and accessible name). Status that isn't asking anything of you (daemons online, a realm's health)
 * uses dots instead.
 */
import { TriangleAlert } from 'lucide-react';

export function Attention_mark({ title, class_name = 'ml-auto' }: { title: string; class_name?: string }) {
	return (
		<span role="img" aria-label={title} title={title} className={`${class_name} inline-grid shrink-0 place-items-center text-[var(--g-warn-text)]`} data-testid="nav-attention">
			<TriangleAlert aria-hidden className="h-4 w-4" strokeWidth={2.2} />
		</span>
	);
}
