import { type Agent, type AgentMessage, agentPauseGate } from "@oh-my-pi/pi-agent-core";
import type { AgentSession, Settings } from "@oh-my-pi/pi-coding-agent";
import { orderedSettings } from "@oh-my-pi/pi-coding-agent/config/all-settings";
import { getKnownRoleIds, getRoleInfo, roleCandidatePool } from "@oh-my-pi/pi-coding-agent/config/model-roles";
import { cfgModelRoleStorage } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { type AnySetting, all, lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { createSettingsHost } from "@oh-my-pi/pi-coding-agent/config/settings-ui";
import type { RestoredQueuedMessage } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import * as queuedMessages from "@oh-my-pi/pi-coding-agent/session/queued-messages";
import pkg from "../../package.json" with { type: "json" };
import {
	expectKeys,
	optionalBoolean,
	optionalStringArray,
	requireBoolean,
	requireInteger,
	requireNullableString,
	requireOneOf,
	requireString,
} from "../args.ts";
import { channel, emitEvent } from "../channel.ts";
import { takeSecretFile } from "../paths.ts";
import { Refusal, VerbError, type VerbHandler, type VerbTable } from "../protocol.ts";
import { goalSnapshot } from "./session/goal.ts";
import { loopState } from "./session/loop.ts";

/** Events pushed by the core verbs' watchers and the channel. */
export const coreEvents = [
	"pause.changed",
	"queue.changed",
	"settings.changed",
	"roles.changed",
	"request.settled",
] as const;

/**
 * omp 18.3.1 emits no event when a message is queued (18.4.4+ has `queue_update`), and a run parked on the pause
 * gate or inside a silent tool emits nothing at all, so the queue is also polled while the session streams.
 */
const QUEUE_POLL_MS = 250;

/** Settings panel choices omp fills at runtime; only the theme lists are reachable from an extension. */
const THEME_SETTINGS: readonly string[] = ["theme.dark", "theme.light"];

function pauseState(): { paused: boolean; pausedAt: number | null } {
	return { paused: agentPauseGate.paused, pausedAt: agentPauseGate.pausedAt ?? null };
}

function queueState(session: AgentSession): { steering: string[]; followUp: string[]; count: number } {
	const queued = session.getQueuedMessages();
	return { steering: [...queued.steering], followUp: [...queued.followUp], count: session.queuedMessageCount };
}

let lastQueue = "";
let queuePoll: Timer | undefined;

/** Emits `queue.changed` when the queue differs from the last one pushed. */
function checkQueue(session: AgentSession): void {
	const state = queueState(session);
	const key = JSON.stringify(state);
	if (key === lastQueue) return;
	lastQueue = key;
	emitEvent("queue.changed", state);
}

/**
 * Whether `getQueuedMessages()` lists a queued message: omp 18.4.4+ lists only user-authored ones and leaves out
 * user messages an agent or extension handed off (`attribution: "agent"`); older versions list every user-queued one.
 * A namespace lookup, because a named import omp does not export fails the whole bundle.
 */
const listedQueuedMessage: (message: AgentMessage) => boolean =
	(queuedMessages as Partial<typeof queuedMessages>).isUserAuthoredQueuedMessage ?? queuedMessages.isUserQueuedMessage;

/**
 * Steering the running response already took through live steering (omp 18.3.3+), which `getQueuedMessages()` lists
 * before the steering queue until the transcript records it.
 */
function liveSteered(session: AgentSession): AgentMessage[] {
	// Typed from the newest omp; 18.3.1 and 18.3.2 lack it.
	const agent: Partial<Pick<Agent, "peekLiveSteeredMessages">> = session.agent;
	return agent.peekLiveSteeredMessages?.() ?? [];
}

/**
 * Removes the message at `index` of `queue.get`'s list for one queue with the hidden companions queued right before
 * it, as `popLastQueuedMessage` removes the last one, and returns it for the composer, images included. omp's
 * `removeQueuedMessage` (18.4.4+) matches by text, so it cannot tell duplicates apart, and returns no images.
 */
function takeQueued(session: AgentSession, mode: "steering" | "followUp", index: number): RestoredQueuedMessage | undefined {
	const steering = [...session.agent.peekSteeringQueue()];
	const followUp = [...session.agent.peekFollowUpQueue()];
	const queue = mode === "steering" ? steering : followUp;
	const live = mode === "steering" ? liveSteered(session).filter(listedQueuedMessage).length : 0;
	if (index < live) {
		throw new Refusal(
			"failed",
			"The running response already took this message; it can no longer be removed.",
			"warning",
		);
	}
	let position = -1;
	for (let i = 0, seen = live; i < queue.length; i++) {
		if (!listedQueuedMessage(queue[i]!)) continue;
		if (seen++ === index) {
			position = i;
			break;
		}
	}
	if (position < 0) return undefined;
	const taken = queue[position]!;
	let start = position;
	while (start > 0 && queuedMessages.isHiddenUserCompanion(queue[start - 1]!)) start--;
	queue.splice(start, position - start + 1);
	// clearQueue() also resets omp's private drain block once the queues are empty; it drops exactly what is
	// left then (user messages and their companions), which is nothing. It leaves live steering alone.
	if (steering.length === 0 && followUp.length === 0) session.clearQueue();
	else session.agent.replaceQueues(steering, followUp);
	return restored(queuedMessages.toRestoredQueuedMessage(taken));
}

/**
 * omp's restored queued message as `Restored` (docs/contracts/ompx.md): the text and images. omp 18.20.3 adds the queue
 * a popped message came from and 19.4.2 its rich text, which the composer does not take.
 */
function restored({ text, images }: RestoredQueuedMessage): Pick<RestoredQueuedMessage, "text" | "images"> {
	return images === undefined ? { text } : { text, images };
}

/** The settings panel's order (omp's domain order), then anything registered outside it. */
function schemaOrder(): AnySetting[] {
	const ordered = orderedSettings();
	const listed = new Set(ordered);
	return [...ordered, ...all().filter(setting => !listed.has(setting))];
}

function requireSetting(path: string): AnySetting {
	const setting = lookup(path);
	if (!setting) throw new VerbError("not_found", `unknown setting: ${path}`);
	return setting;
}

/**
 * Value of the settings layers (the environment is left out, as in omp's settings panel) and the
 * layer that supplies the effective value. Replies land in the run directory's `out.jsonl`, so a
 * configured credential is never sent: it is reported as `redacted`.
 */
function settingValue(setting: AnySetting, settings: Settings): Record<string, unknown> {
	const value = setting.layered(settings);
	const provenance = setting.provenance(settings);
	if (setting.isCredential && value) return { path: setting.id, provenance, redacted: true };
	return { path: setting.id, value: value ?? null, provenance };
}

/** Current value of every visibility condition named by a settings row (`ui.condition`). */
function conditionValues(): Record<string, boolean> {
	const values: Record<string, boolean> = {};
	for (const entry of createSettingsHost().entries) {
		const name = entry.ui?.condition;
		if (name !== undefined && entry.condition) values[name] = entry.condition();
	}
	return values;
}

function settingSchema(setting: AnySetting, themes: readonly string[]): Record<string, unknown> {
	const { definition, ui } = setting;
	const schema: Record<string, unknown> = {
		path: setting.id,
		type: setting.type,
		default: setting.isCredential && setting.default ? null : (setting.default ?? null),
		isCredential: setting.isCredential,
	};
	if (setting.enumValues) schema.enumValues = [...setting.enumValues];
	if (definition.type === "array" && definition.items) {
		schema.items = { values: [...definition.items.values], label: definition.items.label };
	}
	if (definition.pathScoped) schema.pathScoped = { valuesKey: definition.pathScoped.valuesKey };
	if (setting.envName) schema.env = { name: setting.envName, fallback: setting.envFallback };
	if (ui) {
		const options =
			ui.options === "runtime" && THEME_SETTINGS.includes(setting.id)
				? themes.map(theme => ({ value: theme, label: theme }))
				: ui.options;
		schema.ui = {
			tab: ui.tab,
			...(ui.group === undefined ? {} : { group: ui.group }),
			label: ui.label,
			description: ui.description,
			...(ui.warning === undefined ? {} : { warning: ui.warning }),
			...(ui.condition === undefined ? {} : { condition: ui.condition }),
			...(options === undefined ? {} : { options }),
			...(ui.secret === undefined ? {} : { secret: ui.secret }),
			...(ui.ordered === undefined ? {} : { ordered: ui.ordered }),
		};
	}
	return schema;
}

function rolesState(settings: Settings): Record<string, unknown> {
	return {
		storage: cfgModelRoleStorage.get(settings),
		roles: getKnownRoleIds(settings).map(role => {
			const info = getRoleInfo(role, settings);
			return {
				role,
				name: info.name,
				tag: info.tag ?? null,
				section: info.section,
				model: settings.getModelRole(role) ?? null,
				provenance: settings.getModelRoleProvenance(role),
				global: settings.getGlobalModelRole(role) ?? null,
				project: settings.getProjectModelRole(role) ?? null,
			};
		}),
	};
}

/**
 * `value` travels through `in.jsonl` on the host, so credentials must come as `valueFile`: a secret file the
 * app uploaded, deleted as soon as it is read (docs/PLAN.md §5, secrets).
 */
async function incomingValue(args: Record<string, unknown>, setting: AnySetting): Promise<unknown> {
	if ("value" in args === "valueFile" in args) {
		throw new VerbError("bad_request", "exactly one of value and valueFile is required");
	}
	if ("value" in args) {
		if (setting.isCredential) throw new VerbError("bad_request", `${setting.id} is a credential: send it as valueFile`);
		return args.value;
	}
	const text = await takeSecretFile(requireString(args, "valueFile"));
	try {
		return JSON.parse(text);
	} catch {
		throw new VerbError("bad_request", "valueFile does not hold a JSON value");
	}
}

function applySetting(write: () => void): void {
	try {
		write();
	} catch (error) {
		// Setting.set/override only throw on validation (registry.ts assertWritable).
		throw new VerbError("bad_request", error instanceof Error ? error.message : String(error));
	}
}

/** `hello` needs the merged verb table, which only the dispatcher knows. */
export function helloVerb(verbNames: () => readonly string[], events: readonly string[]): VerbHandler {
	return async (args, { pi }) => {
		expectKeys(args, []);
		return {
			companion: { version: pkg.version },
			omp: { version: pi.pi.VERSION },
			channel: channel().kind,
			verbs: [...verbNames()].sort(),
			events: [...events].sort(),
		};
	};
}

export const coreVerbs: VerbTable = {
	"state.snapshot": async (args, { session }) => {
		expectKeys(args, []);
		return {
			pause: pauseState(),
			queue: queueState(session),
			requests: channel().openRequests(),
			goal: goalSnapshot(session),
			loop: loopState(),
		};
	},

	"pause.set": async args => {
		expectKeys(args, ["paused"]);
		if (requireBoolean(args, "paused")) agentPauseGate.pause();
		else agentPauseGate.resume();
		return pauseState();
	},

	"queue.get": async (args, { session }) => {
		expectKeys(args, []);
		return queueState(session);
	},

	"queue.pop": async (args, { session }) => {
		expectKeys(args, []);
		const message = session.popLastQueuedMessage();
		checkQueue(session);
		if (!message) return null;
		return restored(message);
	},

	"queue.take": async (args, { session }) => {
		expectKeys(args, ["mode", "index"]);
		const mode = requireOneOf(args, "mode", ["steering", "followUp"]);
		const index = requireInteger(args, "index", 0, Number.MAX_SAFE_INTEGER);
		const message = takeQueued(session, mode, index);
		checkQueue(session);
		return message ?? null;
	},

	"queue.clear": async (args, { session }) => {
		expectKeys(args, ["interrupt"]);
		const cleared = session.clearQueue({ forInterrupt: optionalBoolean(args, "interrupt") ?? false });
		checkQueue(session);
		return { steering: cleared.steering.map(restored), followUp: cleared.followUp.map(restored) };
	},

	"settings.schema": async (args, { pi }) => {
		expectKeys(args, []);
		// omp 19.2.0 dropped `getAvailableThemes` from its root; `getAvailableThemesWithPaths` is there in every omp.
		const themes = (await pi.pi.getAvailableThemesWithPaths()).map(theme => theme.name);
		const tabs = [...new Set(createSettingsHost().entries.map(entry => entry.ui?.tab))];
		return {
			tabs: tabs.filter(tab => tab !== undefined),
			settings: schemaOrder().map(setting => settingSchema(setting, themes)),
			conditions: conditionValues(),
		};
	},

	"settings.get": async (args, { session }) => {
		expectKeys(args, ["paths"]);
		const paths = optionalStringArray(args, "paths");
		const settings = paths ? paths.map(requireSetting) : schemaOrder();
		return {
			settings: settings.map(setting => settingValue(setting, session.settings)),
			conditions: conditionValues(),
		};
	},

	"settings.set": async (args, { session }) => {
		expectKeys(args, ["path", "value", "valueFile", "scope"]);
		const setting = requireSetting(requireString(args, "path"));
		const scope = requireOneOf(args, "scope", ["global", "override"]);
		const value = await incomingValue(args, setting);
		applySetting(() =>
			scope === "global" ? setting.set(session.settings, value) : setting.override(session.settings, value),
		);
		// Global writes are saved in the background; the reply promises they are on disk.
		if (scope === "global") await session.settings.flush();
		return settingValue(setting, session.settings);
	},

	"settings.unset": async (args, { session }) => {
		expectKeys(args, ["path", "scope"]);
		const setting = requireSetting(requireString(args, "path"));
		if (requireOneOf(args, "scope", ["global", "override"]) === "global") {
			setting.unset(session.settings);
			await session.settings.flush();
		} else {
			setting.clearOverride(session.settings);
		}
		return settingValue(setting, session.settings);
	},

	"roles.get": async (args, { session }) => {
		expectKeys(args, []);
		return rolesState(session.settings);
	},

	"roles.set": async (args, { session }) => {
		expectKeys(args, ["role", "model", "scope"]);
		const role = requireString(args, "role");
		const model = requireNullableString(args, "model");
		const scope = requireOneOf(args, "scope", ["global", "project"]);
		const { settings } = session;
		const write = (): void => {
			if (scope === "global") settings.setModelRole(role, model ?? undefined);
			else if (model === null) settings.clearProjectModelRole(role);
			else settings.setProjectModelRole(role, model);
		};
		write();
		await settings.flush();
		if (scope === "project") {
			// omp 18.3.1's flush() saves the project file without registering the save, so a config-watcher
			// reload running meanwhile does not wait for it: it can read the old file and commit it over
			// this write. With the file now holding the value, writing again makes such a reload re-read
			// (the write bumps its generation check) or overwrites what it already committed.
			write();
			await settings.flush();
		}
		return rolesState(settings);
	},

	"roles.models": async (args, { session }) => {
		expectKeys(args, ["role"]);
		const role = requireString(args, "role");
		const registry = session.modelRegistry;
		await registry.awaitBackgroundRefresh();
		// The role's own pool, as omp's picker and the role's users choose from: a kind role (judge, image, web,
		// speech, dictation) takes models RPC `get_available_models` (chat models only) never lists. Only the fields
		// the app's picker shows: the full entries of every chat model run to megabytes.
		const models = roleCandidatePool(role, session.settings, registry).map(model => ({
			provider: model.provider,
			id: model.id,
			name: model.name,
			reasoning: model.reasoning,
			input: model.input,
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
		}));
		return { models };
	},

	"models.recent": async (args, { session }) => {
		expectKeys(args, []);
		// omp's `model_usage` table in agent.db, newest first: every switch moves its model to the front, and omp's own
		// picker and `^` list order by it. No storage (agent.db did not open): none.
		return { models: session.settings.getStorage()?.getModelUsageOrder() ?? [] };
	},
};

/**
 * Subscribes the push sources of the core verbs. Called once per process, after the channel is
 * bound to the main session.
 */
export function watchCore(session: AgentSession): void {
	agentPauseGate.onChange(() => emitEvent("pause.changed", pauseState()));

	lastQueue = JSON.stringify(queueState(session));
	session.subscribe(() => {
		checkQueue(session);
		if (!session.isStreaming || queuePoll) return;
		queuePoll = setInterval(() => {
			checkQueue(session);
			if (session.isStreaming) return;
			clearInterval(queuePoll);
			queuePoll = undefined;
		}, QUEUE_POLL_MS);
		queuePoll.unref();
	});

	const settings = session.settings;
	const changed = new Set<AnySetting>();
	settings.onEffectiveChange(all(), setting => {
		// Coalesced per microtask: a reload from disk changes many settings at once.
		if (changed.size === 0) {
			queueMicrotask(() => {
				const batch = [...changed];
				changed.clear();
				emitEvent("settings.changed", {
					settings: batch.map(item => settingValue(item, settings)),
					conditions: conditionValues(),
				});
				if (batch.some(item => item.id === "modelRoles")) emitEvent("roles.changed", rolesState(settings));
			});
		}
		changed.add(setting);
	});
}
