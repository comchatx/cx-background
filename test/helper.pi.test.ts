import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, expect, it, vi } from "vitest";
import { backgroundCards, boardOf, type Card, cardText, CHILD, COMMAND, FACTS, fileOf, gone, helperOf, readCard, RUN_ENV, TAB } from "../extensions/background-cards.js";
import { box, messages, textOf, until } from "./box.js";
import { scratch } from "./pi.js";

// A helper's own pi, and cx's beside it on the same board, each in-process on a scripted model with pi-background.

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of closers.splice(0)) await close(); vi.unstubAllEnvs(); });

const WHO = { title: { zh: "购物车守护", en: "Buy Box guard" }, face: 4 };
const started = (command: string) => fauxAssistantMessage([fauxToolCall("bg_run", { command })], { stopReason: "toolUse" });
const said = () => fauxAssistantMessage([fauxText("Noted.")]);

/** A pi in `home`: the helper's, where `run` is its run's folder, else cx's. */
async function pi(home: string, run?: string, limit?: number, session?: string) {
  vi.stubEnv(CHILD, run === undefined ? undefined : "1");
  vi.stubEnv(RUN_ENV, run);
  let bus: { emit(name: string, data: unknown): void } | undefined;
  const made = await box([(api) => { bus = api.events; backgroundCards(api, limit); }], { home, ...(session === undefined ? {} : { session }) });
  let open = true;
  const close = async () => { if (open) { open = false; await made.close(); } };
  closers.push(close);
  const tab = join(made.person, TAB);
  const cards = (): Card[] => readdirSync(tab).filter((one) => /^command-.*\.md$/.test(one)).flatMap((one) => readCard(one, readFileSync(join(tab, one), "utf8")) ?? []);
  return { ...made, close, tab, cards, bus: bus!, of: (helped: boolean) => cards().find((one) => (one.runner !== undefined) === helped) };
}
const runOf = (home: string, status: Record<string, unknown>): string => {
  const dir = join(home, "run");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "status.json"), JSON.stringify(status));
  return dir;
};

it("a helper's job is a card with the helper's name and face; ■'s stop from cx's pi stops it in the helper's, and cx's own job of the same id runs on", async () => {
  const home = scratch();
  const cx = await pi(home);
  cx.bus.emit(FACTS, { version: 1, by: "buy-box", helper: WHO });
  cx.faux.setResponses([started("sleep 30"), said(), said()]);
  await cx.session.prompt("go");
  const helper = await pi(home, runOf(home, { agent: "buy-box", owner: "seller" }));
  helper.faux.setResponses([started("sleep 31"), said(), said(), said()]);
  await helper.session.prompt("go");
  const card = await until(() => helper.of(true), "the helper's card");
  expect(card).toMatchObject({ job: "bg1", command: "sleep 31", status: "running", runner: "buy-box", who: WHO, session: helper.session.sessionManager.getSessionId() });
  expect(card.file).toBe(fileOf(process.pid, "bg1", Date.parse(card.start), true));
  // The helper's start left cx's running card as it was.
  expect(cx.of(false)).toMatchObject({ job: "bg1", command: "sleep 30", status: "running" });
  const key = card.file.slice("command-".length, -".md".length);
  // cx's pi refuses to remove it while it runs.
  await cx.session.prompt(`/${COMMAND} remove ${key}`);
  expect(cx.errors).toEqual(["bg1 is still running"]);
  await cx.session.prompt(`/${COMMAND} stop ${key}`);
  expect((await until(() => cx.cards().find((one) => one.runner !== undefined && one.status === "killed"), "the helper's job stopped")).end).toBeDefined();
  expect(cx.of(false)?.status).toBe("running");
  expect(readdirSync(cx.tab).filter((one) => one.startsWith(".stop-"))).toEqual([]);
  // Stopping one that ended does nothing; × then removes it.
  await cx.session.prompt(`/${COMMAND} stop ${key}`);
  expect(readdirSync(cx.tab).filter((one) => one.startsWith(".stop-"))).toEqual([]);
  await cx.session.prompt(`/${COMMAND} remove ${key}`);
  expect(cx.of(true)).toBeUndefined();
  expect(cx.errors).toEqual(["bg1 is still running"]);
}, 40_000);

it("a helper's job stops at its time limit, and the helper is told", async () => {
  const home = scratch();
  const helper = await pi(home, runOf(home, { agent: "buy-box", owner: "seller" }), 1);
  helper.faux.setResponses([started("sleep 30"), said(), said(), said()]);
  await helper.session.prompt("go");
  await until(() => helper.cards().find((one) => one.status === "killed"), "stopped at its limit");
  await until(() => messages(helper.session).find((one) => one.customType === "cx-background.limit"), "the helper told");
}, 40_000);

it("a helper's pi that ends stops its job: the card says so, cx is told nothing, and the same helper's session is told when it goes on", async () => {
  const home = scratch();
  const run = runOf(home, { agent: "buy-box", owner: "seller" });
  const helper = await pi(home, run, undefined, "new");
  helper.faux.setResponses([started("sleep 30"), said(), said()]);
  await helper.session.prompt("go");
  await until(() => helper.of(true), "the card");
  const session = helper.session.sessionManager.getSessionFile()!;
  await helper.close();
  expect(helper.of(true)).toMatchObject({ status: "cut", cause: "quit", told: false });
  const cx = await pi(home);
  expect(messages(cx.session).filter((one) => one.customType === "cx-background.lost")).toEqual([]);
  expect(cx.of(true)).toMatchObject({ status: "cut", told: false });
  const again = await pi(home, run, undefined, session);
  const told = again.session.sessionManager.getEntries().filter((one) => one.type === "custom_message" && one.customType === "cx-background.lost");
  expect(told.map((one) => textOf((one as { content: unknown }).content))).toEqual([expect.stringMatching(/^Background job lost: bg1 \(sleep 30\), started .+, was stopped when your work before this ended; it did not finish\.$/)]);
  expect(again.of(true)?.told).toBe(true);
}, 40_000);

it("a helper's card whose pi is gone without a word is drawn stopped at cx's next start; one whose pi lives is left", async () => {
  const home = scratch();
  const tab = join(home, "tenant", "board", "seller", TAB);
  mkdirSync(tab, { recursive: true });
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  // Half way between the computer's start and now: a job from before that start is gone, and a fresh computer is up under a minute.
  const at = Date.now() - uptime() * 500;
  const card = (pid: number): Card => ({ file: fileOf(pid, "bg1", at, true), log: "/tmp/x.log", pid, job: "bg1", command: "sleep 9", start: new Date(at).toISOString(), status: "running", runner: "buy-box", session: "s" });
  for (const one of [card(dead), card(process.pid)]) writeFileSync(join(tab, one.file), cardText(one));
  const cx = await pi(home);
  expect(Object.fromEntries(cx.cards().map((one) => [one.pid, one.status]))).toEqual({ [dead]: "cut", [process.pid]: "running" });
  // A life of the computer before this one: its ids name other processes now.
  expect([gone(card(process.pid)), gone(card(process.pid), Date.now())]).toEqual([false, true]);
}, 40_000);

it("a helper's rows go to its asker's board, whoever's environment its pi carries; a run that does not say its helper names none", () => {
  const home = scratch();
  const cwd = join(home, "tenant");
  for (const one of ["seller", "colleague"]) mkdirSync(join(cwd, "board", one), { recursive: true });
  vi.stubEnv("CX_PERSON_FACTS", `Their board directory is ${join(cwd, "board", "colleague")}/.`);
  const run = runOf(home, { agent: "buy-box", owner: "seller" });
  const helper = helperOf({ [CHILD]: "1", [RUN_ENV]: run });
  expect(helper).toEqual({ agent: "buy-box", owner: "seller" });
  expect(boardOf(cwd, helper)).toBe(join(cwd, "board", "seller"));
  expect(boardOf(cwd, undefined)).toBe(join(cwd, "board", "colleague"));
  // An owner with no board here: no row, rather than another person's.
  expect(boardOf(cwd, { agent: "buy-box", owner: "gone" })).toBeUndefined();
  expect([helperOf({ [CHILD]: "1" }), helperOf({})]).toEqual([{ agent: "" }, undefined]);
  expect(existsSync(join(cwd, "board", "gone"))).toBe(false);
});

it("a card is said in the language cx's conversation is held in, a helper's with it, whatever language its task is worded in", async () => {
  const line = (tab: string, card: Card): string => readFileSync(join(tab, card.file), "utf8").trim().split("\n").at(-1)!;
  const home = scratch();
  const cx = await pi(home);
  cx.faux.setResponses([started("sleep 30"), said(), started("sleep 32"), said(), said(), said()]);
  await cx.session.prompt("在后台跑一下");
  expect(line(cx.tab, cx.of(false)!)).toMatch(/^正在运行，开始于 \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
  const helper = await pi(home, runOf(home, { agent: "buy-box", owner: "seller" }));
  helper.faux.setResponses([started("sleep 31"), said(), said()]);
  await helper.session.prompt("Pull the reviews");
  expect(line(helper.tab, helper.of(true)!)).toMatch(/^正在运行，开始于 /);
  await helper.close();
  expect(line(cx.tab, cx.of(true)!)).toMatch(/^已停止，开始于 /);

  const other = await pi(scratch());
  other.faux.setResponses([started("sleep 30"), said(), said()]);
  await other.session.prompt("Run it in the background; the supplier is 义乌水杯厂");
  expect(line(other.tab, other.of(false)!)).toMatch(/^正在运行/);
  await other.session.prompt("Thanks");
  await other.close();
  expect(line(other.tab, other.of(false)!)).toMatch(/^Stopped, started /);
}, 40_000);
