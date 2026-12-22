import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { backgroundCards, cardsIn, cardText, COMMAND, MARK, readCard, RUNNING, TAB, WORK_KEY, type Card } from "../extensions/background-cards.js";
import { box, messages, textOf, until } from "./box.js";

// pi itself, in-process, on a scripted model, with pi-background 0.4.10 and this package's extension, bound as the box binds it (RPC).
afterEach(() => { vi.unstubAllEnvs(); });

/** `bare` hides pi-background's `/bg` from the extension, as an install without it would. */
async function rig(limit?: number, options: Parameters<typeof box>[1] & { readonly bare?: boolean } = {}) {
  const seen = (api: ExtensionAPI): ExtensionAPI => (options.bare ? new Proxy(api, { get: (target, key) => (key === "getCommands" ? () => [] : Reflect.get(target, key)) }) : api);
  const pi = await box([(api: ExtensionAPI) => (limit === undefined ? backgroundCards(seen(api)) : backgroundCards(seen(api), limit))], options);
  const tab = join(pi.person, TAB);
  const cards = (): Card[] => {
    try {
      return readdirSync(tab).filter((one) => one.startsWith("command-") && one.endsWith(".md")).flatMap((one) => readCard(one, readFileSync(join(tab, one), "utf8")) ?? []);
    } catch {
      return [];
    }
  };
  const card = (status: string): Promise<Card> => until(() => cards().find((one) => one.status === status), `a ${status} card`);
  const custom = (type: string) => messages(pi.session).filter((one) => one.customType === type);
  /** Enough scripted answers for the turns pi-background's and this package's messages wake. */
  const answers = (n: number) => Array.from({ length: n }, () => fauxAssistantMessage([fauxText("Noted.")]));
  return { ...pi, tab, cards, card, custom, answers };
}

it("a bash command that moves to the background is a running row, with the work-in-hand key; its exit ends the row and clears the key", async () => {
  const pi = await rig();
  try {
    // A command moves at its own timeout, which is also its limit; one with none moves after 120 s. pi-background's own move key takes the
    // same road (its shared table of movable commands), which the test takes so as not to wait 120 s.
    const movable = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-background.movable")] as Map<string, () => void>;
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "sleep 5; echo pulled" })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    const before = Date.now();
    const turn = pi.session.prompt("pull the orders");
    const move = await until(() => [...movable.values()][0], "the command movable");
    move();
    await turn;
    // The move's result says in its record that the command runs on; the words cx reads are pi-background's own.
    const moved = messages(pi.session).find((one) => one.role === "toolResult" && one.toolName === "bash");
    expect(moved?.details).toEqual({ [MARK]: { running: "bg1" } });
    expect(textOf(moved?.content)).toMatch(/^Still running after \S+, so it moved to the background as bg1\. /);
    const running = await pi.card("running");
    expect(running).toMatchObject({ job: "bg1", command: "sleep 5; echo pulled", pid: process.pid });
    expect(running.file).toBe(`command-${process.pid}-bg1-${Date.parse(running.start)}.md`);
    expect(running.log).toMatch(new RegExp(`/pi-bg/${process.pid}-bg1\\.log$`));
    // The start is the command's own, before the move.
    expect(Date.parse(running.start)).toBeGreaterThanOrEqual(before - 5);
    expect(Date.parse(running.start)).toBeLessThan(before + 900);
    expect(pi.widgets.get(WORK_KEY)).toEqual(["1"]);
    const done = await pi.card("exited");
    expect(done.exit).toBe(0);
    expect(Date.parse(done.end!) - Date.parse(done.start)).toBeGreaterThanOrEqual(4900);
    await until(() => (pi.widgets.has(WORK_KEY) && pi.widgets.get(WORK_KEY) === undefined ? true : undefined), "the key cleared");
  } finally {
    await pi.close();
  }
}, 30_000);

it("without this package a moved command's result carries no mark, as before", async () => {
  const pi = await box();
  try {
    const movable = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-background.movable")] as Map<string, () => void>;
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "sleep 5; echo pulled" })], { stopReason: "toolUse" }), fauxAssistantMessage([fauxText("Noted.")]), fauxAssistantMessage([fauxText("Noted.")])]);
    const turn = pi.session.prompt("pull the orders");
    (await until(() => [...movable.values()][0], "the command movable"))();
    await turn;
    const moved = messages(pi.session).find((one) => one.role === "toolResult" && one.toolName === "bash");
    expect(textOf(moved?.content)).toMatch(/moved to the background as bg1\. /);
    expect(moved?.details).toBeUndefined();
  } finally {
    await pi.close();
  }
}, 30_000);

it("a command that ends before it would move leaves no row, and a bg_run job's exit code ends its row as a failure", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("bash", { command: "echo quick" })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 1; exit 3" })], { stopReason: "toolUse" }),
      ...pi.answers(3),
    ]);
    await pi.session.prompt("go");
    const failed = await pi.card("exited");
    expect(failed).toMatchObject({ job: "bg1", command: "sleep 1; exit 3", exit: 3 });
    expect(pi.cards()).toHaveLength(1);
    // A command that ended in its turn, and a bg_run job, carry no mark.
    const results = messages(pi.session).filter((one) => one.role === "toolResult");
    expect(results.map((one) => [one.toolName, (one.details as Record<string, unknown> | undefined)?.[MARK]])).toEqual([["bash", undefined], ["bg_run", undefined]]);
  } finally {
    await pi.close();
  }
}, 30_000);

it("a watch's match leaves its row running; the stop key's /bg kill stops it with no model call, its one entry pi-background's record; the remove key's command removes only an ended row", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "echo ready; sleep 30", wake_on: "ready" })], { stopReason: "toolUse" }), ...pi.answers(4)]);
    await pi.session.prompt("start the server");
    await until(() => (pi.custom("background-job").some((one) => /matched/.test((one.details as { headline: string }).headline)) ? true : undefined), "the match");
    const running = await pi.card("running");
    const key = running.file.slice("command-".length, -".md".length);
    // × on a running row: an error notice, which the platform answers the page as not done.
    await pi.session.prompt(`/${COMMAND} remove ${key}`);
    expect(pi.errors).toEqual(["bg1 is still running"]);
    expect(pi.cards()).toEqual([running]);
    const calls = pi.faux.state.callCount;
    const entries = pi.session.sessionManager.getEntries().length;
    // ■, as the platform runs the page's command: the text of an RPC prompt.
    await pi.session.prompt("/bg kill bg1");
    const stopped = await pi.card("killed");
    expect(stopped.end).toBeDefined();
    expect(pi.faux.state.callCount).toBe(calls);
    expect(messages(pi.session).filter((one) => one.role === "user").map((one) => textOf(one.content))).toEqual(["start the server"]);
    // pi-background's own record of the kill is the one entry added.
    expect(pi.session.sessionManager.getEntries().slice(entries).map((one) => (one.type === "custom_message" ? one.customType : one.type))).toEqual(["background-job"]);
    // An id already ended, or none: pi-background says so in a notice that is no error, so the page hears done; the row already reads ended.
    await pi.session.prompt("/bg kill bg1");
    await pi.session.prompt("/bg kill bg7");
    expect(pi.notices).toEqual(expect.arrayContaining(["Stopping bg1", "bg1 already killed", "No background job bg7; there's bg1"]));
    expect(pi.errors).toEqual(["bg1 is still running"]);
    await pi.session.prompt(`/${COMMAND} remove ${key}`);
    expect(pi.cards()).toEqual([]);
    // A row already gone is done.
    await pi.session.prompt(`/${COMMAND} remove ${key}`);
    expect(pi.errors).toEqual(["bg1 is still running"]);
    expect(pi.faux.state.callCount).toBe(calls);
  } finally {
    await pi.close();
  }
}, 30_000);

it("the stop key's /bg kill stops a job while a turn is under way, with no model call", async () => {
  const pi = await rig();
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => { release = done; });
  pi.faux.setResponses([
    fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 30" })], { stopReason: "toolUse" }),
    async () => { await held; return fauxAssistantMessage([fauxText("Still going.")]); },
    ...pi.answers(2),
  ]);
  const turn = pi.session.prompt("go");
  try {
    await pi.card("running");
    const calls = pi.faux.state.callCount;
    await pi.session.prompt("/bg kill bg1");
    await until(() => (upstream() === 0 ? true : undefined), "the job stopped mid-turn");
    expect(pi.faux.state.callCount).toBe(calls);
    release();
    await turn;
    await pi.card("killed");
  } finally {
    release();
    await turn.catch(() => undefined);
    await pi.close();
  }
}, 30_000);

it("the remove key's command refuses words that are no row's key, and removes a cut row from an earlier runtime", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses(pi.answers(2));
    const start = "2026-12-04T10:42:00.000Z";
    const left: Card = { file: `command-4242-bg2-${Date.parse(start)}.md`, log: "/tmp/pi-bg/4242-bg2.log", pid: 4242, job: "bg2", command: "npm run build", start, status: "cut", cause: "reload", told: true };
    writeFileSync(join(pi.tab, left.file), cardText(left));
    await pi.session.prompt(`/${COMMAND} remove ../../etc`);
    await pi.session.prompt(`/${COMMAND} bg2`);
    const usage = `Usage: /${COMMAND} remove <pid>-<bgN>-<start ms>[-helper] | stop <pid>-<bgN>-<start ms>-helper`;
    expect(pi.errors).toEqual([usage, usage]);
    expect(pi.cards()).toEqual([left]);
    await pi.session.prompt(`/${COMMAND} remove 4242-bg2-${Date.parse(start)}`);
    expect(pi.cards()).toEqual([]);
    expect(pi.faux.state.callCount).toBe(0);
  } finally {
    await pi.close();
  }
}, 20_000);

it("a moved command stops at the limit cx wrote, counted from its own start, and cx is told and woken", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "sleep 30", timeout: 2 })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    await pi.session.prompt("go");
    const stopped = await pi.card("killed");
    expect(Date.parse(stopped.end!) - Date.parse(stopped.start)).toBeLessThan(4000);
    const [told] = await until(() => (pi.custom("cx-background.limit").length > 0 ? pi.custom("cx-background.limit") : undefined), "cx told");
    expect(textOf(told!.content)).toBe(`Background job bg1 (sleep 30) was stopped at its time limit of 2 s; it did not finish. Its last lines are in its log: ${stopped.log}`);
    // The message woke cx: one more model call after the turn that moved the command.
    await until(() => (pi.faux.state.callCount >= 3 ? true : undefined), "cx woken");
  } finally {
    await pi.close();
  }
}, 30_000);

it("a bg_run job, with wake_on or without, stops at the package's limit", async () => {
  const pi = await rig(2);
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 30", wake_on: "never-printed" })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    await pi.session.prompt("go");
    await pi.card("killed");
    const [told] = await until(() => (pi.custom("cx-background.limit").length > 0 ? pi.custom("cx-background.limit") : undefined), "cx told");
    expect(textOf(told!.content)).toContain("was stopped at its time limit of 2 s");
  } finally {
    await pi.close();
  }
}, 30_000);

it("a turn the seller stops stops the commands that moved in it", async () => {
  const pi = await rig();
  try {
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => { release = done; });
    pi.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("bash", { command: "sleep 30" })], { stopReason: "toolUse" }),
      async () => { await held; return fauxAssistantMessage([fauxText("Still going.")]); },
      ...pi.answers(2),
    ]);
    const movable = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-background.movable")] as Map<string, () => void>;
    const turn = pi.session.prompt("go");
    (await until(() => [...movable.values()][0], "the command movable"))();
    await pi.card("running");
    const stopping = pi.session.abort();
    release();
    await stopping;
    await turn.catch(() => undefined);
    const stopped = await pi.card("killed");
    expect(stopped.job).toBe("bg1");
    expect(pi.custom("cx-background.limit")).toEqual([]);
  } finally {
    await pi.close();
  }
}, 30_000);

const movable = (): Map<string, () => void> => (globalThis as Record<symbol, unknown>)[Symbol.for("pi-background.movable")] as Map<string, () => void>;
const upstream = (): number => ((globalThis as Record<symbol, unknown>)[RUNNING] as () => number)();
const lostLine = (card: Card, cause: string): string =>
  `Background job lost: ${card.job} (${card.command}), started ${card.start.slice(0, 10)} ${card.start.slice(11, 16)} UTC, was stopped when ${cause}; it did not finish.`;

it("a reload cuts a running job: the row is cut, the key cleared, and cx is told once, in the conversation's file before any prompt and with no turn", async () => {
  const pi = await rig(undefined, { session: "new" });
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "python3 pull.py --days 90" })], { stopReason: "toolUse" }), ...pi.answers(4)]);
    writeFileSync(join(pi.cwd, "pull.py"), "import time\ntime.sleep(30)\n");
    const turn = pi.session.prompt("pull ninety days");
    (await until(() => [...movable().values()][0], "the command movable"))();
    await turn;
    const running = await pi.card("running");
    expect(pi.widgets.get(WORK_KEY)).toEqual(["1"]);
    const calls = pi.faux.state.callCount;
    await pi.session.reload();
    const cut = await pi.card("cut");
    expect(cut).toMatchObject({ file: running.file, cause: "reload", told: true });
    expect(pi.widgets.get(WORK_KEY)).toBeUndefined();
    const words = lostLine(cut, "the conversation was reloaded");
    expect(pi.custom("cx-background.lost").map((one) => textOf(one.content))).toEqual([words]);
    // In the file already, and no turn started for it.
    const file = pi.session.sessionManager.getSessionFile()!;
    expect(readFileSync(file, "utf8")).toContain(JSON.stringify(words));
    expect(pi.faux.state.callCount).toBe(calls);
    await pi.session.reload();
    expect(pi.custom("cx-background.lost")).toHaveLength(1);
  } finally {
    await pi.close();
  }
}, 40_000);

it("a told notice outlasts the conversation closing before the seller's next message, and the reopened conversation is not told again", async () => {
  const first = await rig(undefined, { session: "new" });
  let file = "";
  try {
    first.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 30" })], { stopReason: "toolUse" }), ...first.answers(2)]);
    await first.session.prompt("go");
    await first.card("running");
    await first.session.reload();
    await first.card("cut");
    file = first.session.sessionManager.getSessionFile()!;
  } finally {
    await first.close();
  }
  const again = await rig(undefined, { home: first.home, session: file });
  try {
    let sent = "";
    again.faux.setResponses([(context) => { sent = JSON.stringify(context.messages); return fauxAssistantMessage([fauxText("It was stopped.")]); }]);
    expect(again.custom("cx-background.lost")).toHaveLength(1);
    await again.session.prompt("what happened?");
    // The model's first call of the reopened conversation saw the notice.
    expect(sent).toContain("Background job lost: bg1 (sleep 30)");
    expect(again.custom("cx-background.lost")).toHaveLength(1);
  } finally {
    await again.close();
  }
}, 40_000);

it("in a conversation pi has not yet written, a lost job stays owed until pi writes the file with the notice in it, and a replacement before then tells again", async () => {
  const pi = await rig(undefined, { session: "new" });
  try {
    pi.faux.setResponses(pi.answers(2));
    const start = "2026-12-04T10:42:00.000Z";
    const left: Card = { file: `command-4242-bg2-${Date.parse(start)}.md`, log: "/tmp/pi-bg/4242-bg2.log", pid: 4242, job: "bg2", command: "npm run build", start, status: "running" };
    writeFileSync(join(pi.tab, left.file), cardText(left));
    await pi.session.reload();
    const file = pi.session.sessionManager.getSessionFile()!;
    expect(existsSync(file)).toBe(false);
    expect(pi.cards()).toEqual([{ ...left, status: "cut", told: false }]);
    // Replaced before any message: told again in the new runtime, still owed.
    await pi.session.reload();
    expect(pi.cards()).toEqual([{ ...left, status: "cut", told: false }]);
    // pi runs a message's hooks before it writes it: the mark waits for the file.
    let atUser: boolean | undefined;
    const tab = pi.tab;
    pi.session.subscribe((event) => { if (event.type === "message_end" && event.message.role === "user") atUser = readCard(left.file, readFileSync(join(tab, left.file), "utf8"))!.told; });
    await pi.session.prompt("hi");
    expect(atUser).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(JSON.stringify(lostLine(left, "cx's computer stopped")));
    expect(pi.cards()).toEqual([{ ...left, status: "cut", told: true }]);
  } finally {
    await pi.close();
  }
}, 30_000);

it("a job keeps its work-in-hand key and its limit when its row cannot be written", async () => {
  const pi = await rig(1);
  const aside = join(pi.person, "aside");
  try {
    renameSync(pi.tab, aside);
    try {
      pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 8" })], { stopReason: "toolUse" }), ...pi.answers(3)]);
      await pi.session.prompt("go");
      expect(upstream()).toBe(1);
      expect(pi.widgets.get(WORK_KEY)).toEqual(["1"]);
      await until(() => (upstream() === 0 ? true : undefined), "the job stopped at its limit", 120);
      await until(() => (pi.custom("cx-background.limit").length === 1 ? true : undefined), "cx told of the limit");
      await until(() => (pi.widgets.get(WORK_KEY) === undefined ? true : undefined), "the key cleared");
    } finally {
      renameSync(aside, pi.tab);
    }
  } finally {
    await pi.close();
  }
}, 20_000);

it("where /bg is not registered, the limit sends nothing to pi as text and cannot stop the job", async () => {
  const pi = await rig(1, { bare: true });
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 4" })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    await pi.session.prompt("go");
    await pi.card("running");
    await new Promise((done) => setTimeout(done, 1500));
    expect(upstream()).toBe(1);
    expect(pi.cards()[0]!.status).toBe("running");
    expect(messages(pi.session).filter((one) => one.role === "user").map((one) => textOf(one.content))).toEqual(["go"]);
  } finally {
    await pi.close();
  }
}, 20_000);

it("a command pi-background fails to start ends its row failed, with no key held", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "echo hello", cwd: join(pi.cwd, "not-a-directory") })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    await pi.session.prompt("go");
    const failed = await pi.card("failed");
    expect((pi.custom("background-job")[0]!.details as { headline: string }).headline).toMatch(/^bg1 failed · /);
    expect(failed.end).toBeDefined();
    expect(pi.widgets.get(WORK_KEY)).toBeUndefined();
  } finally {
    await pi.close();
  }
}, 20_000);

it("a limit's report that pi holds back while a turn streams still ends the row, tells cx, and is not later called a loss", async () => {
  const pi = await rig(1, { session: "new" });
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => { release = done; });
  pi.faux.setResponses([
    fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 12" })], { stopReason: "toolUse" }),
    async () => { await held; return fauxAssistantMessage([fauxText("Noted.")]); },
    ...pi.answers(4),
  ]);
  const turn = pi.session.prompt("run then hold");
  try {
    await pi.card("running");
    await until(() => (upstream() === 0 ? true : undefined), "the job stopped at its limit", 120);
    await new Promise((done) => setTimeout(done, 5500));
    expect(pi.custom("background-job")).toEqual([]);
    release();
    await turn;
    await pi.card("killed");
    await until(() => (pi.custom("cx-background.limit").length === 1 ? true : undefined), "cx told of the limit");
    await pi.session.reload();
    expect(pi.cards()[0]!.status).toBe("killed");
    expect(pi.custom("cx-background.lost")).toEqual([]);
  } finally {
    release();
    await turn.catch(() => undefined);
    await pi.close();
  }
}, 30_000);

it("a stop pi has recorded, with a reload before the row is drawn, is drawn as it ended and is not told as lost", async () => {
  const pi = await rig(undefined, { session: "new" });
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 15" })], { stopReason: "toolUse" }), ...pi.answers(3)]);
    await pi.session.prompt("start");
    const running = await pi.card("running");
    await pi.session.prompt("/bg kill bg1");
    await until(() => pi.custom("background-job").find((one) => (one.details as { headline: string }).headline.startsWith("bg1 killed")), "the recorded kill", 40);
    expect(upstream()).toBe(0);
    await pi.session.reload();
    expect(pi.cards()).toEqual([{ ...running, status: "killed", end: expect.any(String) }]);
    expect(pi.custom("cx-background.lost")).toEqual([]);
  } finally {
    await pi.close();
  }
}, 20_000);

it("a limit's report held back by a streaming turn and recorded before a reload is drawn killed and is not told as lost", async () => {
  const pi = await rig(1, { session: "new" });
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => { release = done; });
  pi.faux.setResponses([
    fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 12" })], { stopReason: "toolUse" }),
    async () => { await held; return fauxAssistantMessage([fauxText("Noted.")]); },
    ...pi.answers(4),
  ]);
  const turn = pi.session.prompt("run then hold");
  try {
    await pi.card("running");
    await until(() => (upstream() === 0 ? true : undefined), "the job stopped at its limit", 120);
    release();
    await turn;
    // pi-background records the kill once the job's log has closed, which may be after the turn: the reload comes after the record.
    await until(() => pi.custom("background-job").find((one) => (one.details as { headline: string }).headline.startsWith("bg1 killed")), "the recorded kill", 40);
    await pi.session.reload();
    expect(pi.cards()[0]!.status).toBe("killed");
    expect(pi.custom("cx-background.lost")).toEqual([]);
  } finally {
    release();
    await turn.catch(() => undefined);
    await pi.close();
  }
}, 30_000);

it("a stop pi has recorded whose card the runtime's end could not write is drawn as it ended at the next start, and is not told as lost", async () => {
  let tab = "";
  const aside = () => `${tab}-aside`;
  // The board is away only while this package's shutdown writes, and back before the next start reads it.
  const pi = await box([
    (api: ExtensionAPI) => api.on("session_shutdown", (event) => { if (event.reason === "reload") renameSync(tab, aside()); }),
    backgroundCards,
    (api: ExtensionAPI) => api.on("session_shutdown", (event) => { if (event.reason === "reload") renameSync(aside(), tab); }),
  ], { session: "new" });
  tab = join(pi.person, TAB);
  const warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 15" })], { stopReason: "toolUse" }), ...Array.from({ length: 4 }, () => fauxAssistantMessage([fauxText("Noted.")]))]);
    await pi.session.prompt("start");
    const [running] = cardsIn(tab);
    expect(running?.status).toBe("running");
    await pi.session.prompt("/bg kill bg1");
    await until(() => (messages(pi.session).some((one) => one.customType === "background-job" && (one.details as { headline: string }).headline.startsWith("bg1 killed")) ? true : undefined), "the recorded kill", 40);
    expect(upstream()).toBe(0);
    await pi.session.reload();
    expect(existsSync(aside())).toBe(false);
    expect(cardsIn(tab)).toEqual([{ ...running, status: "killed", end: expect.any(String) }]);
    expect(messages(pi.session).filter((one) => one.customType === "cx-background.lost")).toEqual([]);
  } finally {
    warn.mockRestore();
    if (existsSync(aside()) && !existsSync(tab)) renameSync(aside(), tab);
    await pi.close();
  }
}, 20_000);

it("a stop whose ended card could not be written while the runtime ran is drawn as it ended at the next start, and is not told as lost", async () => {
  const pi = await rig(undefined, { session: "new" });
  const aside = `${pi.tab}-aside`;
  const warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "sleep 15" })], { stopReason: "toolUse" }), ...pi.answers(4)]);
    await pi.session.prompt("start");
    const running = await pi.card("running");
    renameSync(pi.tab, aside);
    await pi.session.prompt("/bg kill bg1");
    await until(() => (warn.mock.calls.some(([words]) => String(words).startsWith("cx-background: could not write command-")) ? true : undefined), "the ended card not written", 120);
    renameSync(aside, pi.tab);
    expect(pi.cards()).toEqual([running]);
    await pi.session.reload();
    expect(pi.cards()).toEqual([{ ...running, status: "killed", end: expect.any(String) }]);
    expect(pi.custom("cx-background.lost")).toEqual([]);
  } finally {
    warn.mockRestore();
    if (existsSync(aside) && !existsSync(pi.tab)) renameSync(aside, pi.tab);
    await pi.close();
  }
}, 20_000);
