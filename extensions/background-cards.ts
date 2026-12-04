import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/** The board's tab cx-schedule declares and draws; this package writes its command rows there and declares no page. */
export const TAB = "后台任务";
/** The environment the computer hands each person's pi, naming that person's board. */
export const PERSON_FACTS = "CX_PERSON_FACTS";
/** pi-subagents' mark of the process that hosts helpers' sessions. */
export const CHILD = "PI_SUBAGENT_CHILD";
/** The platform's work-in-hand key: while it reads above zero the computer stays on and the steward's own reloads wait. */
export const WORK_KEY = "comchatx.work/background";
/** pi-background's own count of its running jobs. */
export const RUNNING = Symbol.for("pi-background.running");
/** A command's limit when cx wrote none, and every `bg_run` job's: a job in the background keeps the computer on. */
export const LIMIT_SECONDS = 30 * 60;
const PREFIX = "command-";
const PERSON = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** pi-background's moved bash result: `… moved to the background as bg3. …` ending `log: <path>`. */
const MOVED = /moved to the background as (bg\d+)\./;
const LOG = /\nlog: (\S+)\s*$/;
/** pi-background's end headline: `bg3 exited 0 · 8s`, `bg3 killed · 8s`, `bg3 failed · 8s`. */
const END = /^(bg\d+) (?:exited (-?\d+|null)|(killed)|(failed)) · /;

export type Status = "running" | "exited" | "killed" | "failed" | "cut";
/** What stopped a job that was running when its runtime ended, from `session_shutdown`'s reason; none when the computer stopped without one. */
export type Cause = "quit" | "reload" | "new" | "resume" | "fork";

export type Card = {
  readonly file: string;
  readonly log: string;
  readonly pid: number;
  readonly job: string;
  readonly command: string;
  readonly start: string;
  readonly status: Status;
  readonly exit?: number;
  readonly end?: string;
  readonly cause?: Cause;
  /** Whether cx has been told a cut job was lost. */
  readonly told?: boolean;
};

/** The person's board: the one the computer names (`CX_PERSON_FACTS`), else the one person's directory under `board/`, else none. */
export function personDir(cwd: string, facts: string | undefined = process.env[PERSON_FACTS]): string | undefined {
  const named = facts === undefined ? undefined : /Their board directory is (.+?)\/?\.\s*$/m.exec(facts)?.[1];
  if (named !== undefined && named.trim() !== "") return named.trim();
  let people: string[];
  try {
    people = readdirSync(join(cwd, "board"), { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name);
  } catch {
    return undefined;
  }
  return people.length === 1 && PERSON.test(people[0]!) ? join(cwd, "board", people[0]!) : undefined;
}

/** A job's card file: keyed by its log path's pid and id and by its start, since ids start again after a reload. */
export const fileOf = (pid: number, job: string, start: number): string => `${PREFIX}${pid}-${job}-${start}.md`;

/** The card's file: its facts in its front matter, one a line, each as JSON. */
export function cardText(card: Card): string {
  const facts: [string, unknown][] = [["kind", "command"], ["log", card.log], ["pid", card.pid], ["job", card.job], ["command", card.command], ["start", card.start], ["status", card.status]];
  if (card.exit !== undefined) facts.push(["exit", card.exit]);
  if (card.end !== undefined) facts.push(["end", card.end]);
  if (card.cause !== undefined) facts.push(["cause", card.cause]);
  if (card.told !== undefined) facts.push(["told", card.told]);
  return `---\n${facts.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n`;
}

const STATUSES = new Set<Status>(["running", "exited", "killed", "failed", "cut"]);
const CAUSES = new Set<Cause>(["quit", "reload", "new", "resume", "fork"]);

/** A card file's facts, with the page's press if it left one; none where the file is not this package's card. */
export function readCard(file: string, raw: string): (Card & { readonly press?: string }) | undefined {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1];
  if (head === undefined) return undefined;
  const facts = new Map<string, unknown>();
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(": ");
    if (at <= 0) continue;
    try { facts.set(line.slice(0, at), JSON.parse(line.slice(at + 2))); } catch { /* not a fact */ }
  }
  const [log, pid, job, command, start, status] = ["log", "pid", "job", "command", "start", "status"].map((key) => facts.get(key));
  if (facts.get("kind") !== "command" || typeof log !== "string" || typeof pid !== "number" || typeof job !== "string" || typeof command !== "string"
    || typeof start !== "string" || typeof status !== "string" || !STATUSES.has(status as Status)) return undefined;
  const [exit, end, cause, told, press] = ["exit", "end", "cause", "told", "press"].map((key) => facts.get(key));
  return {
    file, log, pid, job, command, start, status: status as Status,
    ...(typeof exit === "number" ? { exit } : {}),
    ...(typeof end === "string" ? { end } : {}),
    ...(typeof cause === "string" && CAUSES.has(cause as Cause) ? { cause: cause as Cause } : {}),
    ...(typeof told === "boolean" ? { told } : {}),
    ...(typeof press === "string" ? { press } : {}),
  };
}

/** The job a moved bash result names, with its log; none where the result is not a move. */
export function movedOf(text: string): { readonly job: string; readonly log: string } | undefined {
  const job = MOVED.exec(text)?.[1];
  const log = LOG.exec(text)?.[1];
  return job === undefined || log === undefined ? undefined : { job, log };
}

/** How a job ended, from pi-background's headline; none for a headline that is not an end (a watch's match, a held group). */
export function endOf(headline: string): { readonly job: string; readonly status: "exited" | "killed" | "failed"; readonly exit?: number } | undefined {
  const found = END.exec(headline);
  if (found === null) return undefined;
  const job = found[1]!;
  if (found[3] !== undefined) return { job, status: "killed" };
  if (found[4] !== undefined) return { job, status: "failed" };
  const code = Number(found[2]);
  return Number.isInteger(code) ? { job, status: "exited", exit: code } : { job, status: "failed" };
}

/** The limit a command runs under, in seconds: the `timeout` cx wrote, else the package's. */
export const limitOf = (timeout: unknown, otherwise: number = LIMIT_SECONDS): number => (typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0 ? timeout : otherwise);

const CAUSE_WORDS: Record<Cause, string> = {
  quit: "cx's computer was switched off",
  reload: "the conversation was reloaded",
  new: "a new conversation was opened",
  resume: "another conversation was opened",
  fork: "the conversation was forked",
};

const minute = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const shown = (command: string): string => {
  const line = command.trim().split("\n")[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/** What cx is told of jobs a reload, a new conversation or the computer stopping cut short, in pi-background's own register. */
export function lostText(cards: readonly Card[]): string {
  return cards.map((card) =>
    `Background job lost: ${card.job} (${shown(card.command)}), started ${minute(card.start)}, was stopped when ${card.cause === undefined ? "cx's computer stopped" : CAUSE_WORDS[card.cause]}; it did not finish. Its log, possibly incomplete: ${card.log}`,
  ).join("\n");
}

/** What cx is told when a job reaches its limit: pi-background records a kill without waking cx, so the package says it. */
export function limitText(card: Card, seconds: number): string {
  const minutes = seconds % 60 === 0 ? `${seconds / 60} min (${seconds} s)` : `${seconds} s`;
  return `Background job ${card.job} (${shown(card.command)}) was stopped at its time limit of ${minutes}; it did not finish. Its last lines are in its log: ${card.log}`;
}

const write = (dir: string, file: string, body: string): void => {
  const part = join(dir, `.${file}.${process.pid}.part`);
  writeFileSync(part, body);
  renameSync(part, join(dir, file));
};

/** This package's cards in the tab, as their files stand. */
export function cardsIn(tab: string): readonly (Card & { readonly press?: string })[] {
  let files: string[];
  try { files = readdirSync(tab); } catch { return []; }
  return files.filter((file) => file.startsWith(PREFIX) && file.endsWith(".md")).flatMap((file) => {
    try { return readCard(file, readFileSync(join(tab, file), "utf8")) ?? []; } catch { return []; }
  });
}

type Live = { card: Card; readonly limit: number; readonly run: number; timer?: NodeJS.Timeout; limited?: boolean };
type Started = { readonly start: number; readonly command: string };

/** The board's command rows from pi-background's jobs, the work-in-hand key, each job's limit, a stopped turn's jobs stopped, and a lost job told. */
export function backgroundCards(pi: ExtensionAPI, limit: number = LIMIT_SECONDS): void {
  if (process.env[CHILD] === "1") return;
  /** This runtime's jobs, by pi-background's id. */
  const live = new Map<string, Live>();
  /** Calls seen at `tool_call`, by id: their start and command, until their result says whether they moved. */
  const calls = new Map<string, Started>();
  /** Each card's press as it was taken, so a second look before the card is written again does not do it twice. */
  const taken = new Map<string, string>();
  let tab: string | undefined;
  let ctx: ExtensionContext | undefined;
  let watcher: FSWatcher | undefined;
  let ticker: NodeJS.Timeout | undefined;
  let seen = 0;
  let run = 0;
  let shownCount: number | undefined;

  const running = (): Live[] => [...live.values()].filter((one) => one.card.status === "running");
  const count = (): number => {
    const own = (globalThis as Record<symbol, unknown>)[RUNNING];
    return typeof own === "function" ? Number(own()) : running().length;
  };
  const tell = (n: number): void => {
    if (ctx === undefined || !ctx.hasUI || n === shownCount) return;
    shownCount = n;
    ctx.ui.setWidget(WORK_KEY, n > 0 ? [String(n)] : undefined);
  };
  const save = (card: Card): void => { if (tab !== undefined) write(tab, card.file, cardText(card)); };
  const kill = (job: string): Promise<void> => pi.sendUserMessage(`/bg kill ${job}`, { expandPromptTemplates: true } as never) as unknown as Promise<void>;

  const ended = (job: string, status: "exited" | "killed" | "failed", exit?: number): void => {
    const one = live.get(job);
    if (one === undefined || one.card.status !== "running") return;
    clearTimeout(one.timer);
    one.card = { ...one.card, status, ...(exit === undefined ? {} : { exit }), end: new Date().toISOString() };
    save(one.card);
    if (status === "killed" && one.limited) {
      pi.sendMessage({ customType: "cx-background.limit", display: true, content: limitText(one.card, one.limit) }, { triggerTurn: true, deliverAs: "followUp" });
    }
  };
  /** pi-background's ends, read from the conversation's entries: a kill and a group's first success fire no hook another package hears. */
  const look = (): void => {
    if (ctx === undefined) return;
    const entries = ctx.sessionManager.getEntries();
    for (const entry of entries.slice(seen)) {
      if (entry.type !== "custom_message" || entry.customType !== "background-job") continue;
      const end = endOf(String((entry.details as { headline?: unknown } | undefined)?.headline ?? ""));
      if (end !== undefined) ended(end.job, end.status, end.exit);
    }
    seen = entries.length;
    tell(count());
    if (running().length === 0) { clearInterval(ticker); ticker = undefined; }
  };
  const follow = (): void => { ticker ??= setInterval(look, 1000); };

  const begin = (job: string, log: string, started: Started, seconds: number): void => {
    const card: Card = { file: fileOf(process.pid, job, started.start), log, pid: process.pid, job, command: started.command, start: new Date(started.start).toISOString(), status: "running" };
    const one: Live = { card, limit: seconds, run };
    live.set(job, one);
    save(card);
    one.timer = setTimeout(() => { one.limited = true; void kill(job); }, Math.max(0, started.start + seconds * 1000 - Date.now()));
    tell(count());
    follow();
  };

  pi.on("tool_call", (event) => {
    if (event.toolName !== "bash" && event.toolName !== "bg_run") return;
    calls.set(event.toolCallId, { start: Date.now(), command: String((event.input as { command?: unknown }).command ?? "") });
  });
  pi.on("tool_result", (event) => {
    const started = calls.get(event.toolCallId);
    calls.delete(event.toolCallId);
    if (started === undefined || event.isError) return;
    if (event.toolName === "bash") {
      if (event.structuredContent !== undefined) return;
      const moved = movedOf(event.content.map((part) => ("text" in part ? part.text : "")).join(""));
      if (moved !== undefined) begin(moved.job, moved.log, started, limitOf(event.input.timeout, limit));
      return;
    }
    if (event.toolName === "bg_run") {
      const details = event.details as { id?: unknown; log?: unknown } | undefined;
      if (typeof details?.id === "string" && typeof details.log === "string") begin(details.id, details.log, started, limit);
    }
  });

  pi.on("agent_start", () => { run++; });
  /** A turn the seller stopped stops the jobs that moved or started in it. */
  pi.on("agent_end", (event) => {
    const last = [...event.messages].reverse().find((message) => message.role === "assistant") as { stopReason?: string } | undefined;
    if (last?.stopReason !== "aborted") return;
    for (const one of running()) if (one.run === run) void kill(one.card.job);
  });

  const pressed = (): void => {
    if (tab === undefined) return;
    for (const card of cardsIn(tab)) {
      if (card.press === undefined) { taken.delete(card.file); continue; }
      const key = `${card.press}\n${card.status}`;
      if (taken.get(card.file) === key) continue;
      taken.set(card.file, key);
      const { press, ...rest } = card;
      if (press === "remove" && card.status !== "running") { rmSync(join(tab, card.file), { force: true }); continue; }
      const one = live.get(card.job);
      if (press === "stop" && card.status === "running" && card.pid === process.pid && one?.card.file === card.file) { void kill(card.job); continue; }
      save(rest);
    }
  };

  pi.on("session_start", (_event, context) => {
    ctx = context;
    shownCount = undefined;
    tell(0);
    const person = personDir(context.cwd);
    if (person === undefined) return;
    tab = join(person, TAB);
    mkdirSync(tab, { recursive: true });
    seen = context.sessionManager.getEntries().length;
    // A new runtime holds no job: a card still running was cut by a stop that ended its runtime.
    const lost: Card[] = [];
    for (const card of cardsIn(tab)) {
      const { press: _press, ...rest } = card;
      if (rest.status === "running") lost.push({ ...rest, status: "cut", told: false });
      else if (rest.status === "cut" && rest.told === false) lost.push(rest);
    }
    if (lost.length > 0) {
      pi.sendMessage({ customType: "cx-background.lost", display: true, content: lostText(lost) }, { deliverAs: "nextTurn" });
      for (const card of lost) save({ ...card, told: true });
    }
    try { watcher = watch(tab, pressed); } catch { watcher = undefined; }
  });

  pi.on("session_shutdown", (event) => {
    watcher?.close();
    watcher = undefined;
    clearInterval(ticker);
    ticker = undefined;
    for (const one of live.values()) {
      clearTimeout(one.timer);
      if (one.card.status === "running") save({ ...one.card, status: "cut", cause: event.reason, told: false });
    }
    live.clear();
    calls.clear();
    if (ctx?.hasUI) ctx.ui.setWidget(WORK_KEY, undefined);
    ctx = undefined;
  });
}

export default function (pi: ExtensionAPI): void {
  backgroundCards(pi);
}
