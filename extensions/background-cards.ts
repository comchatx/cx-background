import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * The board's tab cx-schedule declares and draws (its `comchatx.board.tab`); this package writes its command rows there and declares no
 * page. A package in pi has no board to ask for another package's tab, so it holds the same plain name.
 */
export const TAB = "background-tasks";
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
/** This package's own command, which the board's page calls to remove an ended row: `/cx-background remove <pid>-<bgN>-<start ms>`. */
export const COMMAND = "cx-background";
/** A row's key, as its card's file name carries it: the job's id with its process and its start, since ids start again after a reload. */
const KEY = /^remove\s+(\d+)-(bg\d+)-(\d+)$/;
const PREFIX = "command-";
/** Node's longest timer; a longer limit is held to it rather than firing at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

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

/** A plain card's title, the package's own name, for a board that draws the file without cx-schedule's page. */
const TITLE = "后台命令";
/** How a command stands, in the words cx-schedule's page says it with, and the time it says it at. */
function standing(card: Card): { readonly words: string; readonly at: string } {
  if (card.status === "running") return { words: "正在运行", at: card.start };
  const at = card.end ?? card.start;
  if (card.status === "killed" || card.status === "cut") return { words: "已停止", at };
  return { words: card.status === "exited" && card.exit === 0 ? "已完成" : "失败", at };
}
/** The command as one line: its first, cut at 80 characters, with … where anything was left out. */
const shortened = (command: string): string => {
  const first = command.split(/\r?\n/)[0] ?? "";
  return first.length > 80 || first !== command ? `${first.slice(0, 80)}…` : first;
};

/** The card's file: its facts in its front matter, one a line, each as JSON; under them, for a board without cx-schedule's page, its words. */
export function cardText(card: Card): string {
  const facts: [string, unknown][] = [["kind", "command"], ["title", TITLE], ["log", card.log], ["pid", card.pid], ["job", card.job], ["command", card.command], ["start", card.start], ["status", card.status]];
  if (card.exit !== undefined) facts.push(["exit", card.exit]);
  if (card.end !== undefined) facts.push(["end", card.end]);
  if (card.cause !== undefined) facts.push(["cause", card.cause]);
  if (card.told !== undefined) facts.push(["told", card.told]);
  const line = shortened(card.command);
  const fence = line.includes("```") ? "````" : "```";
  const { words, at } = standing(card);
  // The time in UTC, said so: the computer's clock is not the seller's.
  const when = `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;
  return `---\n${facts.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${fence}\n${line}\n${fence}\n\n${when} ${words}\n`;
}

const STATUSES = new Set<Status>(["running", "exited", "killed", "failed", "cut"]);
const CAUSES = new Set<Cause>(["quit", "reload", "new", "resume", "fork"]);

/** A card file's facts; none where the file is not this package's card. */
export function readCard(file: string, raw: string): Card | undefined {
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
  const [exit, end, cause, told] = ["exit", "end", "cause", "told"].map((key) => facts.get(key));
  return {
    file, log, pid, job, command, start, status: status as Status,
    ...(typeof exit === "number" ? { exit } : {}),
    ...(typeof end === "string" ? { end } : {}),
    ...(typeof cause === "string" && CAUSES.has(cause as Cause) ? { cause: cause as Cause } : {}),
    ...(typeof told === "boolean" ? { told } : {}),
  };
}

/** The key of the mark a package puts in a tool's result whose work runs on past it: `details["comchatx.work"].running` names that work. */
export const MARK = "comchatx.work";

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
type Entries = ReturnType<ExtensionContext["sessionManager"]["getEntries"]>;
const headlineOf = (entry: Entries[number]): string =>
  entry.type === "custom_message" && entry.customType === "background-job" ? String((entry.details as { headline?: unknown } | undefined)?.headline ?? "") : "";

/**
 * A card no job runs, drawn as it ended: the first end pi-background recorded in this conversation for the card's job at or after its
 * start, else cut, with the cause given. A runtime's end and the next start both draw so, the start for a card the end could not write.
 */
export function closed(card: Card, entries: Entries, cause?: Cause): Card {
  const start = Date.parse(card.start);
  for (const entry of entries) {
    const end = endOf(headlineOf(entry));
    if (end === undefined || end.job !== card.job || Date.parse(entry.timestamp) < start) continue;
    return { ...card, status: end.status, ...(end.exit === undefined ? {} : { exit: end.exit }), end: entry.timestamp };
  }
  return { ...card, status: "cut", ...(cause === undefined ? {} : { cause }), told: false };
}

export function lostText(cards: readonly Card[]): string {
  return cards.map((card) =>
    `Background job lost: ${card.job} (${shown(card.command)}), started ${minute(card.start)}, was stopped when ${card.cause === undefined ? "cx's computer stopped" : CAUSE_WORDS[card.cause]}; it did not finish.`,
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
export function cardsIn(tab: string): readonly Card[] {
  let files: string[];
  try { files = readdirSync(tab); } catch { return []; }
  return files.filter((file) => file.startsWith(PREFIX) && file.endsWith(".md")).flatMap((file) => {
    try { return readCard(file, readFileSync(join(tab, file), "utf8")) ?? []; } catch { return []; }
  });
}

type Live = { card: Card; readonly limit: number; readonly run: number; timer?: NodeJS.Timeout; limited?: boolean };
type Started = { readonly start: number; readonly command: string };

/**
 * The board's command rows from pi-background's jobs, the work-in-hand key, each job's limit, a stopped turn's jobs stopped, and a lost
 * job told. pi-background's state in this process is the truth: the count, the limit and the stop act on it and never wait on a card. A
 * card is written after, and a write that fails changes only the drawing.
 */
export function backgroundCards(pi: ExtensionAPI, limit: number = LIMIT_SECONDS): void {
  if (process.env[CHILD] === "1") return;
  /** This runtime's jobs, by pi-background's id. */
  const live = new Map<string, Live>();
  /** Calls seen at `tool_call`, by id: their start and command, until their result says whether they moved. */
  const calls = new Map<string, Started>();
  /** Cut cards told in a conversation pi has not yet written to its file: told once its first message is in. */
  let owed: Card[] = [];
  const warned = new Set<string>();
  let tab: string | undefined;
  let ctx: ExtensionContext | undefined;
  let ticker: NodeJS.Timeout | undefined;
  let seen = 0;
  let run = 0;
  let shownCount: number | undefined;

  const warn = (key: string, words: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    console.error(`cx-background: ${words}`);
  };
  const running = (): Live[] => [...live.values()].filter((one) => one.card.status === "running");
  /** pi-background's own count of its running jobs; none where the installed pi-background does not give it. */
  const count = (): number => {
    const own = (globalThis as Record<symbol, unknown>)[RUNNING];
    return typeof own === "function" ? Number(own()) || 0 : 0;
  };
  const tell = (n: number): void => {
    if (ctx === undefined || !ctx.hasUI || n === shownCount) return;
    shownCount = n;
    ctx.ui.setWidget(WORK_KEY, n > 0 ? [String(n)] : undefined);
  };
  /** Writes a card; a write that fails is logged once and mended by the card's next write. */
  const save = (card: Card): boolean => {
    if (tab === undefined) return false;
    try {
      write(tab, card.file, cardText(card));
      warned.delete(`write ${card.file}`);
      return true;
    } catch (error) {
      warn(`write ${card.file}`, `could not write ${card.file}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };
  /** Stops a job through pi-background's own command; sends nothing where `/bg` is not registered, since pi would take the text as the seller's. */
  const kill = (job: string): boolean => {
    if (!pi.getCommands().some((command) => command.name === "bg" && command.source === "extension")) {
      warn("no /bg", `could not stop ${job}: pi-background's /bg command is not registered`);
      return false;
    }
    void pi.sendUserMessage(`/bg kill ${job}`, { expandPromptTemplates: true } as never);
    return true;
  };

  const ended = (job: string, status: "exited" | "killed" | "failed", exit?: number): void => {
    const one = live.get(job);
    if (one === undefined || one.card.status !== "running") return;
    clearTimeout(one.timer);
    one.card = { ...one.card, status, ...(exit === undefined ? {} : { exit }), end: new Date().toISOString() };
    tell(count());
    if (status === "killed" && one.limited) {
      pi.sendMessage({ customType: "cx-background.limit", display: true, content: limitText(one.card, one.limit) }, { triggerTurn: true, deliverAs: "followUp" });
    }
    save(one.card);
  };
  /**
   * pi-background's ends, read from the conversation's entries: a kill and a group's first success fire no hook another package hears.
   * Read for as long as a card of this process is drawn running, since pi holds a report back while a turn streams.
   */
  const look = (): void => {
    if (ctx === undefined) return;
    tell(count());
    const entries = ctx.sessionManager.getEntries();
    for (const entry of entries.slice(seen)) {
      const end = endOf(headlineOf(entry));
      if (end !== undefined) ended(end.job, end.status, end.exit);
    }
    seen = entries.length;
    if (running().length === 0) { clearInterval(ticker); ticker = undefined; }
  };
  const follow = (): void => { ticker ??= setInterval(look, 1000); };

  const begin = (job: string, log: string, started: Started, seconds: number): void => {
    const card: Card = { file: fileOf(process.pid, job, started.start), log, pid: process.pid, job, command: started.command, start: new Date(started.start).toISOString(), status: "running" };
    const one: Live = { card, limit: seconds, run };
    live.set(job, one);
    one.timer = setTimeout(() => { one.limited = true; kill(job); }, Math.min(LONGEST_TIMER_MS, Math.max(0, started.start + seconds * 1000 - Date.now())));
    tell(count());
    follow();
    save(card);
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
      if (moved === undefined) return;
      begin(moved.job, moved.log, started, limitOf(event.input.timeout, limit));
      // The result says in its record that the command runs on, for a page that would otherwise time it as ended; the model reads the same words.
      return { details: { ...(event.details as object | undefined), [MARK]: { running: moved.job } } };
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
    for (const one of running()) if (one.run === run) kill(one.card.job);
  });
  /** pi writes a new conversation's file once it holds the seller's message and cx's answer, the notice with them; by `turn_end` both are written. */
  const settle = (): void => {
    const file = ctx?.sessionManager.getSessionFile();
    if (owed.length === 0 || file === undefined || !existsSync(file)) return;
    for (const card of owed) save({ ...card, told: true });
    owed = [];
  };
  pi.on("turn_end", settle);
  pi.on("agent_end", settle);

  /**
   * The page's ×: removes an ended row by its key. A job still running in this process is refused with an error notice, which the platform
   * answers the page as not done; a row already gone is done.
   */
  pi.registerCommand(COMMAND, {
    description: "Remove an ended background command's row from the board: remove <pid>-<bgN>-<start ms>",
    handler: async (args, context) => {
      const key = KEY.exec(args.trim());
      if (key === null) { context.ui.notify(`Usage: /${COMMAND} remove <pid>-<bgN>-<start ms>`, "error"); return; }
      if (tab === undefined) { context.ui.notify("No board to remove a row from", "error"); return; }
      const file = fileOf(Number(key[1]), key[2]!, Number(key[3]));
      const own = [...live.values()].find((one) => one.card.file === file);
      if (own !== undefined && own.card.status === "running") { context.ui.notify(`${own.card.job} is still running`, "error"); return; }
      try {
        rmSync(join(tab, file), { force: true });
      } catch (error) {
        context.ui.notify(`Could not remove the row: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }
      if (own !== undefined) live.delete(own.card.job);
    },
  });

  /**
   * Tells cx of cut jobs. The cards are marked told only once pi has the notice in the conversation's file: at once where the file
   * exists, else once pi first writes it. A card whose mark cannot be written is told again at the next start.
   */
  const tellLost = (context: ExtensionContext, lost: readonly Card[]): void => {
    const content = lostText(lost);
    pi.sendMessage({ customType: "cx-background.lost", display: true, content });
    const delivered = context.sessionManager.getEntries().some((entry) => entry.type === "custom_message" && entry.customType === "cx-background.lost" && entry.content === content);
    if (!delivered) return;
    const file = context.sessionManager.getSessionFile();
    if (file === undefined || existsSync(file)) for (const card of lost) save({ ...card, told: true });
    else owed = [...lost];
  };

  pi.on("session_start", (_event, context) => {
    ctx = context;
    shownCount = undefined;
    tell(count());
    const person = personDir(context.cwd);
    if (person === undefined) return;
    tab = join(person, TAB);
    try { mkdirSync(tab, { recursive: true }); } catch (error) { warn("tab", `could not make ${tab}: ${String(error)}`); }
    seen = context.sessionManager.getEntries().length;
    // A new runtime holds no job: a card still running is one the last runtime's end could not write.
    const entries = context.sessionManager.getEntries();
    const lost: Card[] = [];
    for (const card of cardsIn(tab)) {
      const now = card.status === "running" ? closed(card, entries) : card;
      if (now !== card) save(now);
      if (now.status === "cut" && now.told === false) lost.push(now);
    }
    if (lost.length > 0) tellLost(context, lost);
  });

  pi.on("session_shutdown", (event) => {
    clearInterval(ticker);
    ticker = undefined;
    for (const one of live.values()) clearTimeout(one.timer);
    if (ctx?.hasUI) ctx.ui.setWidget(WORK_KEY, undefined);
    // An end pi already recorded is drawn as it ended, never as cut. A limit's stop drawn here goes without the limit message: no turn
    // can start in a runtime that is ending, and pi-background's own record of the kill is in the conversation.
    const entries = ctx?.sessionManager.getEntries() ?? [];
    ctx = undefined;
    const closing = running().map((one) => closed(one.card, entries, event.reason));
    live.clear();
    calls.clear();
    owed = [];
    for (const card of closing) save(card);
  });
}

export default function (pi: ExtensionAPI): void {
  backgroundCards(pi);
}
