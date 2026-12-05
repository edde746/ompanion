import type { ExtensionUIDialogOptions } from "@oh-my-pi/pi-coding-agent";
import type { HtmlFormData, HtmlFormValue } from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import type {
	ChoiceField,
	FormBlock,
	FormField,
	FormSpan,
	HtmlForm,
	SwipeCard,
	TextField,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import type * as PiTuiFormData from "@oh-my-pi/pi-tui/html-form/data";
import type * as PiTuiFormParse from "@oh-my-pi/pi-tui/html-form/parse";
import { isRecord } from "./args.ts";
import { channel } from "./channel.ts";
import { notifyInput } from "./notify.ts";
import { loadPicture, type Picture, svgPicture } from "./picture.ts";

/** A radio group, checkbox group or `<select>` as the app draws it: omp's `ChoiceField` and the question it answers. */
export interface ChoiceBlock {
	kind: "choice";
	name: string;
	question: string;
	label: FormSpan[];
	multi: boolean;
	select: boolean;
	other: boolean;
	required: boolean;
	options: { value: string; label: FormSpan[]; checked: boolean; disabled: boolean }[];
}

/** An `<input>` or `<textarea>` as the app draws it: omp's `TextField` and the question it answers. */
export interface InputBlock {
	kind: "input";
	name: string;
	question: string;
	label: FormSpan[];
	type: string;
	multiline: boolean;
	value: string;
	placeholder: string;
	required: boolean;
	rows: number;
	min?: number;
	max?: number;
	pattern?: string;
	minLength?: number;
	maxLength?: number;
}

/** What a section or a card shows besides fields. */
export type ContentBlock =
	| { kind: "text"; spans: FormSpan[]; heading: boolean }
	| { kind: "list"; items: FormSpan[][]; ordered: boolean }
	/** Preformatted text; also a Mermaid diagram, drawn as text the way the TUI draws it. */
	| { kind: "pre"; text: string }
	| { kind: "table"; rows: FormSpan[][][]; headerRows: number }
	/** An `<img>` or inline `<svg>`; `uri` is a `data:` URI, null when the picture could not be loaded. */
	| { kind: "image"; alt: string; uri: string | null };

export type FormBlockParams = ContentBlock | ChoiceBlock | InputBlock;

/** A `<booldeck>` card as the app draws it: omp's `SwipeCard` and the question it asks. */
export interface CardParams {
	name: string;
	question: string;
	blocks: ContentBlock[];
	/** What answering yes and no mean: the card's `yes`/`no`, else its deck's, else `Yes`/`No`. */
	yes: string;
	no: string;
}

/** Params of the companion request `form` (docs/contracts/ompx.md). */
export interface FormParams {
	sections: { title: FormSpan[]; blocks: FormBlockParams[] }[];
	/** The cards of the form's `<booldeck>` decks, in order; empty without a deck. */
	cards: CardParams[];
	/**
	 * Set on omp 19.2.0 and later, which take an answer that breaks a field's rules: the app flags it and submits it.
	 * Absent, omp takes an answer only once every field passes them.
	 */
	flagRules?: true;
	/** Milliseconds after which the companion answers by itself; absent when `ask.timeout` is 0. */
	timeout?: number;
	/** Host epoch milliseconds at which that happens. */
	deadline?: number;
}

/** omp's `ExtensionFormDialogResult` (18.18.3+): the form data, flagged when the timeout submitted the defaults. */
export interface FormDialogResult {
	data: HtmlFormData;
	timedOut?: boolean;
}

/** A form as each omp parses it: `<booldeck>` cards only from omp 19.4.0 on. */
type ParsedForm = Omit<HtmlForm, "cards"> & { cards?: SwipeCard[] };

/** omp's form functions the companion uses. */
export interface HtmlForms {
	parseHtmlForm(html: string): HtmlForm;
	defaultFormData(form: HtmlForm): HtmlFormData;
	fieldQuestions(form: HtmlForm): Map<FormField, string>;
	fieldError(field: FormField, value: HtmlFormValue | undefined): string | undefined;
	isArrayChoice(field: ChoiceField): boolean;
	/** omp 19.4.0+, the first omp that parses cards. */
	cardQuestion?(card: SwipeCard): string;
}

/**
 * omp's own form parser and data rules, so a form means here what it means in the TUI. Imported on the first form:
 * omp has these modules from 18.18.3, the first omp whose `ask` tool calls `formDialog`, in pi-tui up to 19.1 and in
 * the coding agent from 19.2.0, so a static import would stop the companion from loading in other omp releases.
 */
async function loadHtmlForms(ompVersion: string): Promise<HtmlForms> {
	if (Bun.semver.order(ompVersion, "19.2.0") < 0) {
		const [parse, data] = await Promise.all([
			piTuiFormModule<typeof PiTuiFormParse>("parse"),
			piTuiFormModule<typeof PiTuiFormData>("data"),
		]);
		return {
			parseHtmlForm: html => ({ ...parse.parseHtmlForm(html), cards: [] }),
			defaultFormData: data.defaultFormData,
			fieldQuestions: data.fieldQuestions,
			fieldError: data.fieldError,
			isArrayChoice: data.isArrayChoice,
		};
	}
	const [parse, data] = await Promise.all([
		import("@oh-my-pi/pi-coding-agent/tools/html-form/parse"),
		import("@oh-my-pi/pi-coding-agent/tools/html-form/data"),
	]);
	return {
		parseHtmlForm: html => {
			// omp parses `<booldeck>` cards from 19.4.0 on.
			const form: ParsedForm = parse.parseHtmlForm(html);
			return { ...form, cards: form.cards ?? [] };
		},
		defaultFormData: data.defaultFormData,
		fieldQuestions: data.fieldQuestions,
		fieldError: data.fieldError,
		isArrayChoice: data.isArrayChoice,
		...(typeof Reflect.get(data, "cardQuestion") === "function" ? { cardQuestion: data.cardQuestion } : {}),
	};
}

/**
 * One of the form modules omp up to 19.1 keeps in pi-tui. omp 19.2.0 refuses to load an extension whose source names a
 * pi-tui module its own pi-tui lacks (`PiTuiImportError`), and these are gone from it, so the specifier is built at run
 * time. omp up to 19.1 resolves a written `@oh-my-pi/*` import only by rewriting the extension's source into its
 * bundled registry's `omp-legacy-pi-bundled:<specifier>`, which a built name never gets, so the companion asks for that
 * one itself (a release binary or npm install; a source checkout of omp has no registry). The cast is the module's type
 * omp up to 19.1 has.
 */
async function piTuiFormModule<T>(name: "parse" | "data"): Promise<T> {
	return (await import(`omp-legacy-pi-bundled:@oh-my-pi/pi-tui/html-form/${name}`)) as T;
}

function choiceBlock(field: ChoiceField, question: string): ChoiceBlock {
	return {
		kind: "choice",
		name: field.name,
		question,
		label: field.label,
		multi: field.multi,
		select: field.select,
		other: field.other,
		required: field.required,
		options: field.options.map(({ value, label, checked, disabled }) => ({ value, label, checked, disabled })),
	};
}

function inputBlock(field: TextField, question: string): InputBlock {
	const { name, label, type, multiline, value, placeholder, required, rows } = field;
	return {
		kind: "input",
		name,
		question,
		label,
		type,
		multiline,
		value,
		placeholder,
		required,
		rows,
		...(field.min === undefined ? {} : { min: field.min }),
		...(field.max === undefined ? {} : { max: field.max }),
		...(field.pattern === undefined ? {} : { pattern: field.pattern }),
		...(field.minLength === undefined ? {} : { minLength: field.minLength }),
		...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
	};
}

function dataUri(picture: Picture): string {
	return `data:${picture.mime};base64,${Buffer.from(picture.bytes).toString("base64")}`;
}

/**
 * A block that is not a field. Pictures load here, on the host, as the TUI loads them (a URL, a `data:` URI, a path
 * relative to `cwd`), and travel as `data:` URIs, so the app neither fetches nor reads anything for them. A Mermaid
 * diagram (omp 19.4.0+) is drawn as text by omp's own renderer, as the TUI draws it, or shown as its source when that
 * fails.
 */
async function contentBlock(
	block: Exclude<FormBlock, { kind: "field" }>,
	options: { cwd: string; signal?: AbortSignal },
): Promise<ContentBlock> {
	switch (block.kind) {
		case "image": {
			const uri = await loadPicture(block.src, options).then(dataUri, () => null);
			return { kind: "image", alt: block.alt, uri };
		}
		case "svg":
			return { kind: "image", alt: block.alt, uri: dataUri(svgPicture(block.markup)) };
		case "mermaid": {
			// Imported with the first diagram: only omp releases whose forms have diagrams need to have it.
			const { renderMermaidAsciiSafe } = await import("@oh-my-pi/pi-utils/mermaid-ascii");
			return { kind: "pre", text: renderMermaidAsciiSafe(block.source, { colorMode: "none" }) ?? block.source };
		}
		case "text":
			return { kind: "text", spans: block.spans, heading: block.heading };
		case "list":
			return { kind: "list", items: block.items, ordered: block.ordered };
		case "pre":
			return { kind: "pre", text: block.text };
		case "table":
			return { kind: "table", rows: block.rows, headerRows: block.headerRows };
	}
}

/**
 * The form as the app draws it. Fields and cards without a `name` submit nothing, so they are left out, and so is a
 * section left empty.
 */
export async function formParams(
	form: HtmlForm,
	forms: Pick<HtmlForms, "fieldQuestions" | "cardQuestion">,
	options: { cwd: string; signal?: AbortSignal },
): Promise<FormParams> {
	const questions = forms.fieldQuestions(form);
	const sections = await Promise.all(
		form.sections.map(async section => {
			const blocks = await Promise.all(
				section.blocks.map(async (block): Promise<FormBlockParams[]> => {
					if (block.kind !== "field") return [await contentBlock(block, options)];
					const { field } = block;
					if (!field.name) return [];
					const question = questions.get(field) ?? field.name;
					return [field.kind === "choice" ? choiceBlock(field, question) : inputBlock(field, question)];
				}),
			);
			return { title: section.title, blocks: blocks.flat() };
		}),
	);
	const cards = await Promise.all(
		form.cards
			.filter(card => card.name)
			.map(
				async (card): Promise<CardParams> => ({
					name: card.name,
					question: forms.cardQuestion?.(card) ?? card.name,
					// A card holds content only; omp leaves its controls out.
					blocks: await Promise.all(
						card.blocks.flatMap(block => (block.kind === "field" ? [] : [contentBlock(block, options)])),
					),
					yes: card.yes,
					no: card.no,
				}),
			),
	);
	return { sections: sections.filter(section => section.blocks.length > 0 || section.title.length > 0), cards };
}

/**
 * A choice's submitted value: enabled options' values (in option order for a group), and where the UI adds "Other",
 * the typed text in place of a radio's value or after a checkbox group's values.
 */
function choiceAnswer(field: ChoiceField, raw: unknown, array: boolean): HtmlFormValue | undefined {
	const values = field.options.flatMap(option => (option.disabled ? [] : [option.value]));
	if (array) {
		if (raw === undefined) return [];
		if (!Array.isArray(raw) || !raw.every(value => typeof value === "string")) {
			throw new Error(`form answer: "${field.name}" must be a list of strings`);
		}
		const typed = raw.filter(value => !values.includes(value));
		if (typed.length > (field.other ? 1 : 0)) {
			throw new Error(`form answer: "${field.name}" lists a value no option has`);
		}
		return [...values.filter(value => raw.includes(value)), ...typed];
	}
	if (raw === undefined) return undefined;
	if (typeof raw !== "string") throw new Error(`form answer: "${field.name}" must be a string`);
	if (!values.includes(raw) && !field.other) {
		throw new Error(`form answer: "${field.name}" is ${JSON.stringify(raw)}, which no option has`);
	}
	return raw;
}

function inputAnswer(field: TextField, raw: unknown): HtmlFormValue {
	if (raw === undefined) return "";
	if (typeof raw === "string") return raw;
	if (typeof raw === "number" && (field.type === "number" || field.type === "range")) return raw;
	throw new Error(`form answer: "${field.name}" must be text`);
}

/**
 * Maps the app's answer to omp's form result: the hidden inputs, every named field's value, then every named card
 * answered yes (`true`) or no (`false`); a skipped card is left out, as omp's swipe deck leaves it out. With
 * `enforceRules` (omp before 19.2.0) each field's value is checked by omp's own rules (`fieldError`), as that TUI
 * checks it before it submits; later omp flags a value that breaks them and submits it anyway.
 *
 * @throws Error when the answer does not fit the form.
 */
export function formAnswer(
	value: unknown,
	form: HtmlForm,
	forms: Pick<HtmlForms, "fieldQuestions" | "fieldError" | "isArrayChoice">,
	enforceRules: boolean,
): FormDialogResult {
	if (!isRecord(value) || value.kind !== "submit") throw new Error('form answer kind must be "submit"');
	const answered = value.data;
	if (!isRecord(answered)) throw new Error("form answer data must be an object");
	const named = form.fields.filter(field => field.name);
	const cards = form.cards.filter(card => card.name);
	for (const name of Object.keys(answered)) {
		if (!named.some(field => field.name === name) && !cards.some(card => card.name === name)) {
			throw new Error(`form answer: no field is named "${name}"`);
		}
	}
	const questions = forms.fieldQuestions(form);
	const data: HtmlFormData = Object.fromEntries(form.hidden);
	for (const field of named) {
		const raw = answered[field.name];
		const submitted =
			field.kind === "choice" ? choiceAnswer(field, raw, forms.isArrayChoice(field)) : inputAnswer(field, raw);
		const error = enforceRules ? forms.fieldError(field, submitted) : undefined;
		if (error) throw new Error(`form answer: ${questions.get(field) ?? field.name}: ${error}`);
		if (submitted !== undefined) data[field.name] = submitted;
	}
	for (const card of cards) {
		const raw = answered[card.name];
		if (raw === undefined) continue;
		if (typeof raw !== "boolean") throw new Error(`form answer: card "${card.name}" must be true or false`);
		data[card.name] = raw;
	}
	return { data };
}

/**
 * `ctx.ui.formDialog` for rpc-ui: omp's `ask` tool shows its HTML form through it when present (omp 18.18.3+), else
 * asks field by field with `select`/`input`/`editor`. The companion enforces the timeout itself, because no device may
 * be attached when it expires; like the TUI it then submits the form's preselected values.
 */
export function formDialog(
	cwd: () => string,
	ompVersion: string,
): (html: string, dialogOptions?: ExtensionUIDialogOptions) => Promise<FormDialogResult | undefined> {
	// omp 19.2.0 stopped refusing answers that break a field's rules: its TUI flags them and submits them.
	const enforceRules = Bun.semver.order(ompVersion, "19.2.0") < 0;
	return async (html, dialogOptions) => {
		const forms = await loadHtmlForms(ompVersion);
		const form = forms.parseHtmlForm(html);
		const outer = dialogOptions?.signal;
		const params = await formParams(form, forms, { cwd: cwd(), signal: outer });
		const first = form.fields.find(field => field.name);
		const question = first ? (forms.fieldQuestions(form).get(first) ?? first.name) : params.cards[0]?.question;
		if (question !== undefined) notifyInput(question);
		const timeout = dialogOptions?.timeout !== undefined && dialogOptions.timeout > 0 ? dialogOptions.timeout : undefined;
		const expiry = new AbortController();
		const signal = outer ? AbortSignal.any([outer, expiry.signal]) : expiry.signal;
		const timer = timeout === undefined ? undefined : setTimeout(() => expiry.abort(), timeout);
		const sent: FormParams = {
			...params,
			...(enforceRules ? {} : { flagRules: true as const }),
			...(timeout === undefined ? {} : { timeout, deadline: Date.now() + timeout }),
		};
		try {
			const value = await channel().request("form", sent, signal);
			if (value !== undefined) return formAnswer(value, form, forms, enforceRules);
			if (expiry.signal.aborted && !outer?.aborted) {
				dialogOptions?.onTimeout?.();
				return { data: forms.defaultFormData(form), timedOut: true };
			}
			return undefined;
		} finally {
			clearTimeout(timer);
		}
	};
}
