import { afterAll, beforeAll, expect, test, vi } from "bun:test";
import type { AgentSession, ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { AgentRegistry, type RegisterInput } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import type { VerbContext } from "../src/protocol.ts";
import { type AgentRow, agentVerbs, installAgentRoster } from "../src/verbs/session/agents.ts";
import { eventsSince, rpcUi } from "./rpc-ui.ts";

interface Updated {
	seq: number;
	agents: AgentRow[];
	removed: string[];
}

const registry = AgentRegistry.global();
const metrics = { tokens: 1200, requests: 3, tools: 4, cost: 0.02, durationMs: 9000, durationKind: "span" as const };

function parked(id: string, fields: Partial<RegisterInput> = {}): RegisterInput {
	return {
		id,
		displayName: id,
		kind: "sub",
		parentId: "Main",
		session: null,
		sessionFile: `/s/${id}.jsonl`,
		status: "parked",
		...fields,
	};
}

/** The `agents.updated` events since `since`, after the roster's 100 ms debounce ran out. */
function updatesSince(since: number): Updated[] {
	vi.advanceTimersByTime(100);
	return eventsSince(since, "agents.updated").flatMap(frame => (frame.kind === "event" ? [frame.data as Updated] : []));
}

async function list(): Promise<{ seq: number; agents: AgentRow[] }> {
	const handler = agentVerbs["agents.list"];
	if (!handler) throw new Error("agents.list is not registered");
	// agents.list reads only the process-wide registry.
	return (await handler({}, {} as unknown as VerbContext)) as { seq: number; agents: AgentRow[] };
}

beforeAll(() => {
	vi.useFakeTimers();
	// A session without a file has no earlier transcripts to register. The fakes implement what the roster touches.
	installAgentRoster({ on() {} } as unknown as ExtensionAPI, { sessionFile: null } as unknown as AgentSession);
});

afterAll(() => {
	for (const id of ["Alpha", "Beta", "Gamma"]) registry.unregister(id);
	vi.useRealTimers();
});

test("agents.updated sends the rows changed and the ids dropped since the last one; agents.list its seq", async () => {
	const since = rpcUi.frames.length;
	const task = "a".repeat(300);
	// An emoji whose low surrogate falls on the cut.
	const straddling = `${"b".repeat(198)}😀${"b".repeat(10)}`;
	const history = { agent: "task", metrics, outputPath: "/s/Alpha.md" };
	registry.register(parked("Alpha", { activity: task, history }));
	registry.register(parked("Beta", { activity: straddling }));
	const [first, ...more] = updatesSince(since);
	expect(more).toEqual([]);
	expect(first?.removed).toEqual([]);
	expect(first?.agents.find(row => row.id === "Alpha")).toEqual({
		id: "Alpha",
		displayName: "Alpha",
		kind: "sub",
		parentId: "Main",
		status: "parked",
		sessionFile: "/s/Alpha.jsonl",
		createdAt: expect.any(Number),
		lastActivity: expect.any(Number),
		activity: `${"a".repeat(199)}…`,
		history: { agent: "task", metrics },
	});
	expect(first?.agents.find(row => row.id === "Beta")?.activity).toBe(`${"b".repeat(198)}…`);
	const seq = first?.seq ?? 0;

	registry.setHistory("Beta", { metrics });
	expect(updatesSince(since).slice(1)).toEqual([
		{ seq: seq + 1, agents: [expect.objectContaining({ id: "Beta", history: { metrics } })], removed: [] },
	]);

	registry.unregister("Alpha");
	registry.register(parked("Gamma"));
	expect(updatesSince(since).slice(2)).toEqual([
		{ seq: seq + 2, agents: [expect.objectContaining({ id: "Gamma" })], removed: ["Alpha"] },
	]);

	const roster = await list();
	expect(roster.seq).toBe(seq + 2);
	expect(roster.agents.map(row => row.id)).toEqual(expect.arrayContaining(["Beta", "Gamma"]));
	expect(roster.agents.some(row => row.id === "Alpha")).toBe(false);
});
