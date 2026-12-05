/**
 * omp's form modules as omp 18.18.3 to 19.1.1 have them, in pi-tui (`packages/tui/src/html-form/`). omp 19.2.0 moved
 * them to `@oh-my-pi/pi-coding-agent/tools/html-form/`, whose types the companion's dev types carry; `form.ts` imports
 * these on the older omp only. Their forms have no `<booldeck>` cards.
 */
declare module "@oh-my-pi/pi-tui/html-form/parse" {
	import type { HtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";

	export function parseHtmlForm(html: string): Omit<HtmlForm, "cards">;
}

declare module "@oh-my-pi/pi-tui/html-form/data" {
	export {
		defaultFormData,
		fieldError,
		fieldQuestions,
		isArrayChoice,
	} from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
}
