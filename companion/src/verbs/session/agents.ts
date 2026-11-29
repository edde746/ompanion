import { type AgentSession, type ExtensionAPI, logger } from "@oh-my-pi/pi-coding-agent";
import { AgentLifecycleManager } from "@oh-my-pi/pi-coding-agent/registry/agent-lifecycle";
import {
	type AgentHistorySummary,
	type AgentKind,
	type AgentRef,
	AgentRegistry,
	type AgentStatus,
} from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { registerPersistedSubagents } from "@oh-my-pi/pi-coding-agent/registry/persisted-agents";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";
import { expectKeys, requireString } from "../../args.ts";
import { emitEvent } from "../../channel.ts";
import { VerbError, type VerbTable } from "../../protocol.ts";

/** One roster row: what the app's Agent Hub reads of the registry's `AgentRef`. */
export interface AgentRow {
	id: string;
	displayName: string;
	kind: AgentKind;
	parentId?: string;
	status: AgentStatus;
	sessionFile: string | null;
	createdAt: number;
	lastActivity: number;
	activity?: string;
	history?: Pick<AgentHistorySummary, "agent" | "resolvedModel" | "metrics">;
}

/**
 * Longest `activity`, in UTF-16 code units. A parked agent's is its task, which omp keeps up to 1,000 characters, and
 * the Agent Hub shows two lines of it: on a session with 3,761 agents, uncut, it was 3.7 MB of a 6.4 MB roster.
 */
const maxActivity = 200;

function agentRow(ref: AgentRef): AgentRow {
	const { activity, history } = ref;
	let clipped = activity;
	if (activity !== undefined && activity.length > maxActivity) {
		// Cut ahead of a high surrogate rather than between it and its low half.
		const end = /[\uD800-\uDBFF]/.test(activity.charAt(maxActivity - 2)) ? maxActivity - 2 : maxActivity - 1;
		clipped = `${activity.slice(0, end)}…`;
	}
	return {
		id: ref.id,
		displayName: ref.displayName,
		kind: ref.kind,
		parentId: ref.parentId,
		status: ref.status,
		sessionFile: ref.sessionFile,
		createdAt: ref.createdAt,
		lastActivity: ref.lastActivity,
		activity: clipped,
		history: history && { agent: history.agent, resolvedModel: history.resolvedModel, metrics: history.metrics },
	};
}

/** Same coalescing window as omp's collab host roster broadcast (collab/host.ts:77). */
const ROSTER_DEBOUNCE_MS = 100;
let rosterTimer: Timer | undefined;
/** Ids of the agents the registry changed or dropped since the last `agents.updated`. */
let changedIds = new Set<string>();
/** `seq` of the last `agents.updated`, which `agents.list` reports too. */
let rosterSeq = 0;

/**
 * Pushes `agents.updated` with the rows of the agents changed since the last one after every burst of registry changes,
 * and registers the subagent and advisor transcripts of the session omp opens or switches to. omp registers them only
 * when the TUI opens its agent hub or a task spawns (`ensurePersistedRoster`), so until then rpc-ui lists the main
 * agent alone. Rows, not the roster: opening a session with 4,785 agents took about 50 events either way, 301 MB as
 * whole rosters and 5.9 MB as rows, and one status change after it 10.5 MB against 0.6 KB.
 */
export function installAgentRoster(pi: ExtensionAPI, session: AgentSession): void {
	const registry = AgentRegistry.global();
	registry.onChange(event => {
		changedIds.add(event.ref.id);
		if (rosterTimer) return;
		rosterTimer = setTimeout(() => {
			rosterTimer = undefined;
			const agents: AgentRow[] = [];
			const removed: string[] = [];
			for (const id of changedIds) {
				const ref = registry.get(id);
				if (ref) agents.push(agentRow(ref));
				else removed.push(id);
			}
			changedIds = new Set();
			rosterSeq += 1;
			emitEvent("agents.updated", { seq: rosterSeq, agents, removed });
		}, ROSTER_DEBOUNCE_MS);
	});
	pi.on("session_switch", () => registerTranscripts(session));
	registerTranscripts(session);
}

/**
 * The TUI agent hub's load (agent-hub-runtime.ts `loadPersisted`): parked refs first, then each transcript's metrics.
 * Not awaited: the registry pushes each step as `agents.updated`. A scan stops once omp leaves its session file.
 */
function registerTranscripts(session: AgentSession): void {
	const file = session.sessionFile;
	registerPersistedSubagents(AgentRegistry.global(), file, {
		shouldContinue: () => session.sessionFile === file,
	}).catch((error: unknown) => {
		logger.warn("ompx: registering the session's subagent transcripts failed", { file, error: String(error) });
	});
}

/** A subagent the app may control: the main agent goes through RPC, advisors are read-only transcripts. */
function subagentRef(args: Record<string, unknown>): AgentRef {
	const id = requireString(args, "id");
	const ref = AgentRegistry.global().get(id);
	if (!ref) throw new VerbError("not_found", `no agent ${id}`);
	if (ref.kind === "advisor") throw new VerbError("bad_request", `${id} is a read-only advisor transcript`);
	if (ref.kind === "main") throw new VerbError("bad_request", `${id} is the main agent; use the RPC commands`);
	return ref;
}

export const agentVerbs: VerbTable = {
	"agents.list": async args => {
		expectKeys(args, []);
		return { seq: rosterSeq, agents: AgentRegistry.global().list().map(agentRow) };
	},

	// Mirrors the TUI transcript viewer (agent-transcript-viewer.ts:549-559): revive if parked, then
	// prompt with streamingBehavior "steer", which steers a running turn or starts a turn on an idle agent.
	"subagent.steer": async args => {
		expectKeys(args, ["id", "text"]);
		const ref = subagentRef(args);
		const text = requireString(args, "text").trim();
		if (!text) throw new VerbError("bad_request", "text must not be blank");
		const live = await AgentLifecycleManager.global().ensureLive(ref.id);
		const steered = live.isStreaming;
		const started = Promise.withResolvers<void>();
		const stopWatching = live.subscribeRunState(state => {
			if (state === "running") started.resolve();
		});
		const run = live.prompt(text, { streamingBehavior: "steer" });
		try {
			// A steer resolves once queued. A prompt to an idle agent resolves only when its whole turn
			// ends, so reply as soon as that turn has started.
			await Promise.race([run, started.promise]);
		} finally {
			stopWatching();
		}
		run.catch((error: unknown) => {
			logger.error("ompx subagent.steer: turn failed", { id: ref.id, error: String(error) });
		});
		return { id: ref.id, delivery: steered ? "steer" : "prompt" };
	},

	// The collab host's kill (collab/host.ts:1078-1089): abort a running turn, then release with a
	// tombstone so a later persisted-agent scan does not resurrect the transcript as parked.
	"subagent.kill": async args => {
		expectKeys(args, ["id"]);
		const ref = subagentRef(args);
		if (ref.status === "running" && ref.session) await ref.session.abort({ reason: USER_INTERRUPT_LABEL });
		const released = await AgentLifecycleManager.global().release(ref.id, ref, { tombstone: true });
		return { id: ref.id, released, status: AgentRegistry.global().get(ref.id)?.status ?? null };
	},

	"subagent.revive": async args => {
		expectKeys(args, ["id"]);
		const ref = subagentRef(args);
		await AgentLifecycleManager.global().ensureLive(ref.id);
		return { id: ref.id, status: AgentRegistry.global().get(ref.id)?.status ?? null };
	},
};
