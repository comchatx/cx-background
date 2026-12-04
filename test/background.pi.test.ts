import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { backgroundCards, cardText, readCard, TAB, WORK_KEY, type Card } from "../extensions/background-cards.js";
import { box, messages, textOf, until } from "./box.js";

// pi itself, in-process, on a scripted model, with pi-background 0.4.10 and this package's extension, bound as the box binds it (RPC).
afterEach(() => { vi.unstubAllEnvs(); });

async function rig(limit?: number) {
  const pi = await box([(api: ExtensionAPI) => (limit === undefined ? backgroundCards(api) : backgroundCards(api, limit))]);
  const tab = join(pi.person, TAB);
  const cards = (): Card[] => {
    try {
      return readdirSync(tab).filter((one) => one.startsWith("command-") && one.endsWith(".md")).flatMap((one) => readCard(one, readFileSync(join(tab, one), "utf8")) ?? []);
    } catch {
      return [];
    }
  };
  const card = (status: string): Promise<Card> => until(() => cards().find((one) => one.status === status), `a ${status} card`);
  const press = (one: Card, what: string): void => { writeFileSync(join(tab, one.file), cardText(one).replace(/\n---\n$/, `\npress: ${JSON.stringify(what)}\n---\n`)); };
  const custom = (type: string) => messages(pi.session).filter((one) => one.customType === type);
  /** Enough scripted answers for the turns pi-background's and this package's messages wake. */
  const answers = (n: number) => Array.from({ length: n }, () => fauxAssistantMessage([fauxText("Noted.")]));
  return { ...pi, tab, cards, card, press, custom, answers };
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
  } finally {
    await pi.close();
  }
}, 30_000);

it("a watch's match leaves its row running; ■ stops it through /bg kill with no model call; × removes an ended row and only an ended one", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bg_run", { command: "echo ready; sleep 30", wake_on: "ready" })], { stopReason: "toolUse" }), ...pi.answers(4)]);
    await pi.session.prompt("start the server");
    await until(() => (pi.custom("background-job").some((one) => /matched/.test((one.details as { headline: string }).headline)) ? true : undefined), "the match");
    const running = await pi.card("running");
    // × on a running row is not taken: the row is written again without the press.
    pi.press(running, "remove");
    await until(() => (readFileSync(join(pi.tab, running.file), "utf8").includes("press:") ? undefined : true), "the press dropped");
    expect(pi.cards()[0]!.status).toBe("running");
    const calls = pi.faux.state.callCount;
    pi.press(running, "stop");
    const stopped = await pi.card("killed");
    expect(stopped.end).toBeDefined();
    expect(pi.faux.state.callCount).toBe(calls);
    expect(messages(pi.session).filter((one) => one.role === "user").map((one) => textOf(one.content))).toEqual(["start the server"]);
    pi.press(stopped, "remove");
    await until(() => (pi.cards().length === 0 ? true : undefined), "the row removed");
  } finally {
    await pi.close();
  }
}, 30_000);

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

it("a reload cuts a running job: the row is cut, the key is cleared, and cx is told once, with the seller's next message", async () => {
  const pi = await rig();
  try {
    const movable = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-background.movable")] as Map<string, () => void>;
    pi.faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "python3 pull.py --days 90" })], { stopReason: "toolUse" }), ...pi.answers(4)]);
    writeFileSync(join(pi.cwd, "pull.py"), "import time\ntime.sleep(30)\n");
    const turn = pi.session.prompt("pull ninety days");
    (await until(() => [...movable.values()][0], "the command movable"))();
    await turn;
    const running = await pi.card("running");
    expect(pi.widgets.get(WORK_KEY)).toEqual(["1"]);
    await pi.session.reload();
    const cut = await pi.card("cut");
    expect(cut).toMatchObject({ file: running.file, cause: "reload", told: true });
    expect(pi.widgets.get(WORK_KEY)).toBeUndefined();
    // Told with the next message, not by a turn of its own.
    expect(pi.custom("cx-background.lost")).toEqual([]);
    await pi.session.prompt("what happened?");
    const lost = pi.custom("cx-background.lost");
    expect(lost).toHaveLength(1);
    expect(textOf(lost[0]!.content)).toBe(
      `Background job lost: bg1 (python3 pull.py --days 90), started ${cut.start.slice(0, 10)} ${cut.start.slice(11, 16)} UTC, was stopped when the conversation was reloaded; it did not finish. Its log, possibly incomplete: ${cut.log}`,
    );
    await pi.session.reload();
    await pi.session.prompt("and now?");
    expect(pi.custom("cx-background.lost")).toHaveLength(1);
  } finally {
    await pi.close();
  }
}, 40_000);

it("a row left running by a computer that stopped without a shutdown is cut at the next start, and cx is told", async () => {
  const pi = await rig();
  try {
    pi.faux.setResponses(pi.answers(2));
    const start = "2026-12-04T10:42:00.000Z";
    const left: Card = { file: `command-4242-bg2-${Date.parse(start)}.md`, log: "/tmp/pi-bg/4242-bg2.log", pid: 4242, job: "bg2", command: "npm run build", start, status: "running" };
    writeFileSync(join(pi.tab, left.file), cardText(left));
    await pi.session.reload();
    await pi.session.prompt("hi");
    expect(textOf(pi.custom("cx-background.lost")[0]!.content)).toBe(
      "Background job lost: bg2 (npm run build), started 2026-12-04 10:42 UTC, was stopped when cx's computer stopped; it did not finish. Its log, possibly incomplete: /tmp/pi-bg/4242-bg2.log",
    );
    expect(pi.cards()).toEqual([{ ...left, status: "cut", told: true }]);
  } finally {
    await pi.close();
  }
}, 30_000);
