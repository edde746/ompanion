import type { AgentSession, ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { CallParseError, parseCall } from "./args.ts";
import { askDialog } from "./ask.ts";
import { bindChannel, type Channel, channel, errorFrame, eventFrame, replyFrame } from "./channel.ts";
import { formDialog } from "./form.ts";
import { registerHtmlRender } from "./html-render.ts";
import { IDLE_EXIT_EVENT, idleRun, installIdleExit, tracked } from "./idle.ts";
import { installKeepAwake } from "./keep-awake.ts";
import { installNotifications, notifyVerbs } from "./notify.ts";
import { type CallRequest, Refusal, type SlashCommand, VerbError, type VerbTable } from "./protocol.ts";
import { coreEvents, coreVerbs, helloVerb, watchCore } from "./verbs/core.ts";
import { installSessionHooks, sessionCommands, sessionEvents, sessionVerbs } from "./verbs/session.ts";
import { continuationScheduled } from "./verbs/session/goal.ts";
import { iterationScheduled } from "./verbs/session/loop.ts";

const events: readonly string[] = [...coreEvents, ...sessionEvents, IDLE_EXIT_EVENT];

function mergeVerbs(...tables: VerbTable[]): VerbTable {
	const merged: Record<string, VerbTable[string]> = {};
	for (const table of tables) {
		for (const [name, handler] of Object.entries(table)) {
			if (Object.hasOwn(merged, name)) throw new Error(`ompx: verb ${name} is defined twice`);
			merged[name] = handler;
		}
	}
	return merged;
}

const verbs: VerbTable = mergeVerbs(
	{ hello: helloVerb(() => Object.keys(verbs), events) },
	coreVerbs,
	sessionVerbs,
	notifyVerbs,
);

function mainSession(pi: ExtensionAPI): AgentSession | undefined {
	// From omp 18.18 the registry holds a handle that may stand for a session on another thread; the main agent's is
	// this thread's AgentSession.
	const session = pi.pi.AgentRegistry.global().get(pi.pi.MAIN_AGENT_ID)?.session;
	return session instanceof pi.pi.AgentSession ? session : undefined;
}

let mainBound = false;

/**
 * Binds the channel on the main session's `session_start`. omp re-runs this factory for every
 * subagent session (task/executor.ts `preloadedPreparedExtensions`) with the module evaluated once,
 * so everything process-wide happens here, once, for the session that owns the RPC UI.
 */
async function bindMain(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (mainBound || !ctx.hasUI) return;
	const session = mainSession(pi);
	if (!session || ctx.sessionManager !== session.sessionManager) return;
	// The raw UI object, not the per-handler proxy in `ctx.ui`: omp's tools read `askDialog` and `formDialog` from it.
	const ui = session.extensionRunner?.getUIContext();
	if (!ui) return;
	mainBound = true;
	// omp 18.4.9+ declares `askDialog` as a getter without a setter on the RPC UI class (its own ask dialog, off until a
	// host sends `set_ask_dialog`), so assigning it throws in this strict module; an own property shadows the getter.
	// omp's `ask` calls `askDialog` up to 18.18.2 and `formDialog` (absent from the RPC UI) from 18.18.3.
	if (bindChannel(ui).kind === "output") {
		Object.defineProperty(ui, "askDialog", { value: askDialog, writable: true, configurable: true });
		const cwd = () => mainSession(pi)?.sessionManager.getCwd() ?? process.cwd();
		const dialog = formDialog(cwd, pi.pi.VERSION);
		Object.defineProperty(ui, "formDialog", { value: dialog, writable: true, configurable: true });
		// omp 19 leaves tool-call intents off in RPC while no settings layer sets them, as only the TUI showed them.
		// The app shows them too, so it holds the setting's default (on) the way omp pins its protocol defaults, until
		// the user configures the setting. omp read the setting when it built the agent and its system prompt, and a
		// pin that keeps the setting's value is no change to its listeners, so the companion applies it to both.
		const intents = Bun.semver.order(pi.pi.VERSION, "19.0.0") >= 0 ? lookup("tools.intentTracing") : undefined;
		if (intents && !intents.isConfigured(session.settings)) {
			intents.pinDefault(session.settings);
			session.agent.intentTracing = intents.get(session.settings) === true;
			// Newer omp schedules prompt changes around the model's prompt cache; older omp (absent from the current
			// typings) rebuilds the prompt at once. Every supported omp has one of the two.
			if ("proposeHeadRefresh" in session && typeof session.proposeHeadRefresh === "function") {
				await session.proposeHeadRefresh();
			} else if ("refreshBaseSystemPrompt" in session && typeof session.refreshBaseSystemPrompt === "function") {
				await session.refreshBaseSystemPrompt();
			} else {
				throw new Error("omp offers no way to refresh its system prompt");
			}
		}
	}
	watchCore(session);
	await installSessionHooks(pi, session);
	if (process.platform === "darwin") installKeepAwake(session);
	// Last: a broken launch environment throws here, after everything else is in place. Notifications subscribe after
	// the goal and loop hooks, which schedule the next turn in the same `agent_end`.
	const run = idleRun(process.env, process.argv);
	if (run) {
		installNotifications(session, ui, run, () => continuationScheduled() || iterationScheduled());
		installIdleExit(session, run);
	}
}

async function dispatch(call: CallRequest, pi: ExtensionAPI, ctx: ExtensionCommandContext, out: Channel): Promise<void> {
	const handler = Object.hasOwn(verbs, call.verb) ? verbs[call.verb] : undefined;
	if (!handler) {
		out.send(errorFrame(call.callId, "bad_request", `unknown verb: ${call.verb}`));
		return;
	}
	const session = mainSession(pi);
	if (!session) {
		out.send(errorFrame(call.callId, "failed", "the main session is not registered"));
		return;
	}
	try {
		const result = await handler(call.args, {
			callId: call.callId,
			pi,
			ctx,
			session,
			emit: (event, data) => out.send(eventFrame(event, data)),
			request: (method, params, signal) => out.request(method, params, signal),
		});
		out.send(replyFrame(call.callId, result));
	} catch (error) {
		if (error instanceof VerbError) out.send(errorFrame(call.callId, error.code, error.message));
		else out.send(errorFrame(call.callId, "failed", error instanceof Error ? error.message : String(error)));
	}
}

export default function ompx(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => bindMain(pi, ctx));
	registerHtmlRender(pi);
	pi.registerCommand("ompx", {
		description: "ompanion companion channel (docs/contracts/ompx.md)",
		handler: (args, ctx) =>
			tracked(async () => {
				// Unbound (omp without an RPC UI) leaves no way to reply: `channel()` throws, omp reports
				// it as `extension_error`.
				const out = channel();
				let call: CallRequest;
				try {
					call = parseCall(args);
				} catch (error) {
					if (!(error instanceof CallParseError)) throw error;
					out.send(errorFrame(error.callId, "bad_request", error.message));
					return;
				}
				await dispatch(call, pi, ctx, out);
			}),
	});
	for (const [name, command] of Object.entries(sessionCommands)) {
		pi.registerCommand(name, {
			description: command.description,
			handler: async (args, ctx) => runSessionCommand(pi, command, args, ctx),
		});
	}
	// omp 19.8 runs `/goal`, `/guided-goal` and `/loop` as rpc builtins of its own, ahead of extension commands. The
	// input hook runs before both, so a typed command reaches the companion's goal and loop modes on every omp.
	pi.on("input", (event, ctx) => {
		if (event.source !== "rpc" || !event.text.startsWith("/")) return undefined;
		const space = event.text.search(/\s/);
		const name = event.text.slice(1, space < 0 ? undefined : space);
		const command = Object.hasOwn(sessionCommands, name) ? sessionCommands[name] : undefined;
		if (!command) return undefined;
		runSessionCommand(pi, command, space < 0 ? "" : event.text.slice(space + 1).trim(), ctx);
		return { handled: true };
	});
}

function runSessionCommand(pi: ExtensionAPI, command: SlashCommand, args: string, ctx: ExtensionContext): void {
	// Bound like `ompx`: without the main session's RPC UI, `channel()` throws (`extension_error`).
	channel();
	const session = mainSession(pi);
	if (!session) throw new Error("the main session is not registered");
	// Not awaited: the TUI runs these as builtins, outside its prompt path, so a dialog they wait on does not hold the
	// goal continuation or the loop. omp counts an awaited handler as an admitted submission.
	tracked(() => command.handler(args, ctx, session)).catch(error => {
		// The TUI shows a refused or failed mode command as a notice (builtin-modes.ts runWithDetachedModeDraft).
		if (error instanceof Refusal) ctx.ui.notify(error.message, error.level);
		else ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
	});
}
