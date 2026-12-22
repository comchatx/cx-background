import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * The board's tab cx-schedule declares and draws (its `comchatx.board.tab`); this package writes its command rows there and declares no
 * page. A package in pi has no board to ask for another package's tab, so it holds the same plain name.
 */
export const TAB = "background-tasks";
/** The environment the computer hands each person's pi, naming that person's board. */
export const PERSON_FACTS = "CX_PERSON_FACTS";
/** The mark of a helper's own pi. */
export const CHILD = "PI_SUBAGENT_CHILD";
/** The folder of a helper's run, which the package that runs helpers hands the helper's pi: its `status.json` names the helper and whose it is. */
export const RUN_ENV = "CX_HELPER_RUN";
/** cx-schedule's channel on which a helper's facts are said, `{ version: 1, by, helper: { title: { zh, en }, face } }`. */
export const FACTS = "cx-schedule:run:v1:state";
/** The helpers' facts as cx's pi last heard them, in the tab beside the cards, for the helpers' own pi, which hear no such word. */
const FACTS_FILE = ".helpers.json";
/** `zh` or `en`, the language cx's conversation is held in: in the tab, for a conversation not yet begun and for helpers, whose task cx words. */
const LANGUAGE_FILE = ".language";
/** The platform's work-in-hand key: while it reads above zero the computer stays on and the steward's own reloads wait. */
export const WORK_KEY = "comchatx.work/background";
/** pi-background's own count of its running jobs. */
export const RUNNING = Symbol.for("pi-background.running");
/** A command's limit when cx wrote none, and every `bg_run` job's: a job in the background keeps the computer on. */
export const LIMIT_SECONDS = 30 * 60;
/** This package's own command, which the board's page calls: `remove <key>` for an ended row, `stop <key>` for a helper's job. */
export const COMMAND = "cx-background";
/**
 * A row's key, as its card's file name carries it: the job's id with its process and its start, since ids start again after a reload, and
 * `-helper` for a helper's job. A cx-schedule from before helpers' jobs were listed reads no such name, so it draws no row whose ■ would
 * stop cx's own job of the same id.
 */
const KEY = /^(remove|stop)\s+(\d+-bg\d+-\d+(-helper)?)$/;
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
  /** Whether its session has been told a cut job was lost. */
  readonly told?: boolean;
  /** A helper's job: the helper by name, as a task's card names it ("" where its run does not say), its facts where they were said, and its session. */
  readonly runner?: string;
  readonly who?: unknown;
  readonly session?: string;
};

/** The helper whose pi this is, by its run's own record, and the person it works for; none in cx's pi. */
export function helperOf(env: NodeJS.ProcessEnv = process.env): { readonly agent: string; readonly owner?: string } | undefined {
  if (env[CHILD] !== "1") return undefined;
  let status: Record<string, unknown> = {};
  try { status = JSON.parse(readFileSync(join(env[RUN_ENV] ?? "", "status.json"), "utf8")) as Record<string, unknown>; } catch { /* a run that does not say */ }
  const { agent, owner } = status;
  return { agent: typeof agent === "string" ? agent : "", ...(typeof owner === "string" && PERSON.test(owner) ? { owner } : {}) };
}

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

/**
 * The board a session's rows go to: a helper's are its asker's, as its run says. A helper's next run can be started by the run before it,
 * another person's, whose environment it then carries.
 */
export function boardOf(cwd: string, helper: ReturnType<typeof helperOf>): string | undefined {
  const person = personDir(cwd);
  if (helper?.owner === undefined || (person !== undefined && basename(person) === helper.owner)) return person;
  const own = join(person === undefined ? join(cwd, "board") : dirname(person), helper.owner);
  return existsSync(own) ? own : undefined;
}

/** Whether the process that ran a card's job is gone: ended, or of a life of the computer before this one, whose ids name other processes now. */
export function gone(card: Card, bootMs = Date.now() - uptime() * 1000): boolean {
  if (Date.parse(card.start) < bootMs) return true;
  try { process.kill(card.pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code !== "EPERM"; }
}

/** A job's card file: keyed by its log path's pid and id and by its start, since ids start again after a reload; a helper's says so. */
export const fileOf = (pid: number, job: string, start: number, helped = false): string => `${PREFIX}${pid}-${job}-${start}${helped ? "-helper" : ""}.md`;

/** How a command stands, in the words cx-schedule's page says it with, in one language; and its time, said to be its start or its end. */
function standing(card: Card, zh: boolean): string {
  // The time in UTC, said so: the computer's clock is not the seller's.
  const when = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
  if (card.status === "running") return zh ? `正在运行，开始于 ${when(card.start)}` : `Running, started ${when(card.start)}`;
  const [word, words] = card.status === "killed" || card.status === "cut" ? ["Stopped", "已停止"] : card.status === "exited" && card.exit === 0 ? ["Done", "已完成"] : ["Failed", "失败"];
  // A card without its end's time gives the one it has, as what it is.
  if (card.end === undefined) return zh ? `${words}，开始于 ${when(card.start)}` : `${word}, started ${when(card.start)}`;
  return zh ? `${words}，结束于 ${when(card.end)}` : `${word}, ended ${when(card.end)}`;
}
/** The command as one line: its first, cut at 80 characters, with … where anything was left out. */
const shortened = (command: string): string => {
  const first = command.split(/\r?\n/)[0] ?? "";
  return first.length > 80 || first !== command ? `${first.slice(0, 80)}…` : first;
};

/** The card's file: its facts in its front matter, one a line, each as JSON, its title the command; under them, for a board without cx-schedule's page, how it stands. */
export function cardText(card: Card, zh = false): string {
  const facts: [string, unknown][] = [["kind", "command"], ["title", shortened(card.command)], ["log", card.log], ["pid", card.pid], ["job", card.job], ["command", card.command], ["start", card.start], ["status", card.status]];
  if (card.exit !== undefined) facts.push(["exit", card.exit]);
  if (card.end !== undefined) facts.push(["end", card.end]);
  if (card.cause !== undefined) facts.push(["cause", card.cause]);
  if (card.told !== undefined) facts.push(["told", card.told]);
  for (const key of ["runner", "who", "session"] as const) if (card[key] !== undefined) facts.push([key, card[key]]);
  return `---\n${facts.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${standing(card, zh)}\n`;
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
  const [exit, end, cause, told, runner, who, session] = ["exit", "end", "cause", "told", "runner", "who", "session"].map((key) => facts.get(key));
  return {
    file, log, pid, job, command, start, status: status as Status,
    ...(typeof exit === "number" ? { exit } : {}),
    ...(typeof end === "string" ? { end } : {}),
    ...(typeof cause === "string" && CAUSES.has(cause as Cause) ? { cause: cause as Cause } : {}),
    ...(typeof told === "boolean" ? { told } : {}),
    ...(typeof runner === "string" ? { runner } : {}),
    ...(who === undefined ? {} : { who }),
    ...(typeof session === "string" ? { session } : {}),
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
  // A helper's pi ends with its work, the computer still on.
  const why = (card: Card): string => card.runner !== undefined && (card.cause ?? "quit") === "quit" ? "your work before this ended"
    : card.cause === undefined ? "cx's computer stopped" : CAUSE_WORDS[card.cause];
  return cards.map((card) =>
    `Background job lost: ${card.job} (${shown(card.command)}), started ${minute(card.start)}, was stopped when ${why(card)}; it did not finish.`,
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

/** The helpers' facts in the tab, by helper; none where the file is missing or does not read. */
function factsIn(tab: string): Record<string, unknown> {
  try { const all = JSON.parse(readFileSync(join(tab, FACTS_FILE), "utf8")) as unknown; return typeof all === "object" && all !== null ? all as Record<string, unknown> : {}; } catch { return {}; }
}
/**
 * Whether a conversation is held in Chinese: more than half of its messages from the seller have a Chinese character. The computer is told
 * no language of the seller's, so their own words say it; none where they have written nothing yet.
 */
export function inChinese(entries: Entries): boolean | undefined {
  const said = entries.flatMap((entry) => (entry.type === "message" && entry.message.role === "user" ? [JSON.stringify(entry.message.content)] : []));
  return said.length === 0 ? undefined : said.filter((one) => /\p{Script=Han}/u.test(one)).length * 2 > said.length;
}
/** The file by which cx's pi asks the pi of a helper to stop a job: beside the job's card, under a dot name the board does not list. */
const stopFile = (tab: string, file: string): string => join(tab, `.stop-${file}`);

/**
 * The board's command rows from pi-background's jobs, the work-in-hand key, each job's limit, a stopped turn's jobs stopped, and a lost
 * job told. pi-background's state in this process is the truth: the count, the limit and the stop act on it and never wait on a card. A
 * card is written after, and a write that fails changes only the drawing.
 */
export function backgroundCards(pi: ExtensionAPI, limit: number = LIMIT_SECONDS): void {
  const helper = helperOf();
  /** What a helper's card says of whose it is; nothing on cx's own. */
  let whose: Pick<Card, "runner" | "session"> = {};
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
  const zh = (): boolean => {
    const own = ctx === undefined || helper !== undefined ? undefined : inChinese(ctx.sessionManager.getEntries());
    if (own !== undefined) return own;
    try { return readFileSync(join(tab!, LANGUAGE_FILE), "utf8") === "zh"; } catch { return ctx !== undefined && inChinese(ctx.sessionManager.getEntries()) === true; }
  };
  /** Writes a card; a write that fails is logged once and mended by the card's next write. */
  const save = (card: Card): boolean => {
    if (tab === undefined) return false;
    try {
      const who = helper === undefined ? undefined : factsIn(tab)[helper.agent];
      write(tab, card.file, cardText(who === undefined ? card : { ...card, who }, zh()));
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
    if (helper !== undefined && tab !== undefined) rmSync(stopFile(tab, one.card.file), { force: true });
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
    // A stop the seller asked of a helper's job, handed over by cx's pi.
    if (helper !== undefined && tab !== undefined) for (const one of running()) {
      const asked = stopFile(tab, one.card.file);
      if (existsSync(asked)) { rmSync(asked, { force: true }); kill(one.card.job); }
    }
    if (running().length === 0) { clearInterval(ticker); ticker = undefined; }
  };
  const follow = (): void => { ticker ??= setInterval(look, 1000); };

  const begin = (job: string, log: string, started: Started, seconds: number): void => {
    const card: Card = { ...whose, file: fileOf(process.pid, job, started.start, helper !== undefined), log, pid: process.pid, job, command: started.command, start: new Date(started.start).toISOString(), status: "running" };
    const one: Live = { card, limit: seconds, run };
    live.set(job, one);
    one.timer = setTimeout(() => { one.limited = true; kill(job); }, Math.min(LONGEST_TIMER_MS, Math.max(0, started.start + seconds * 1000 - Date.now())));
    tell(count());
    follow();
    save(card);
  };

  /** cx's language, kept before a tool of its turn can start a command or a helper. */
  let kept: boolean | undefined;
  pi.on("tool_call", (event) => {
    if (helper === undefined && tab !== undefined && kept !== zh()) {
      kept = zh();
      try { write(tab, LANGUAGE_FILE, kept ? "zh" : "en"); } catch (error) { warn("language", `could not write ${LANGUAGE_FILE}: ${String(error)}`); }
    }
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
   * The cards of helpers' jobs still drawn running whose pi is gone without writing their end: drawn cut, told to the helper where its
   * session goes on. A helper's end wakes cx, so cx's next turn's end mends them.
   */
  const closeGone = (): void => {
    if (helper !== undefined || tab === undefined) return;
    for (const card of cardsIn(tab)) if (card.runner !== undefined && card.status === "running" && gone(card)) save(closed(card, []));
  };
  pi.on("agent_end", closeGone);

  /**
   * The page's keys: × removes an ended row by its key; ■ on a helper's row stops its job, which runs in the helper's pi, by a file that
   * pi looks for each second. Removing a job still running is refused with an error notice, which the platform answers the page as not
   * done; a row already gone, or already ended, is done.
   */
  pi.registerCommand(COMMAND, {
    description: "The board's keys for background commands: remove <key>, an ended row; stop <key>, a helper's running job",
    handler: async (args, context) => {
      const key = KEY.exec(args.trim());
      if (key === null || (key[1] === "stop" && key[3] === undefined)) { context.ui.notify(`Usage: /${COMMAND} remove <pid>-<bgN>-<start ms>[-helper] | stop <pid>-<bgN>-<start ms>-helper`, "error"); return; }
      if (tab === undefined) { context.ui.notify(`No board to ${key[1]} a row on`, "error"); return; }
      closeGone();
      const file = `${PREFIX}${key[2]!}.md`;
      const own = [...live.values()].find((one) => one.card.file === file);
      const card = own?.card ?? cardsIn(tab).find((one) => one.file === file);
      // A card of cx's own that no job of this process holds is one an earlier pi left; a helper's still running is its pi's.
      const at = card?.status === "running" && (own !== undefined || card.runner !== undefined);
      try {
        if (key[1] === "stop") { if (at) writeFileSync(stopFile(tab, file), ""); return; }
        if (at) { context.ui.notify(`${card.job} is still running`, "error"); return; }
        rmSync(join(tab, file), { force: true });
      } catch (error) {
        context.ui.notify(`Could not ${key[1]} it: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }
      if (own !== undefined) live.delete(own.card.job);
    },
  });

  /** What helpers are called and their faces, as said in cx's pi: kept in the tab for the helpers' own pi to put on their cards. */
  const faces = new Map<string, unknown>();
  const keepFaces = (): void => {
    if (helper !== undefined || tab === undefined || faces.size === 0) return;
    const before = JSON.stringify(factsIn(tab)), now = JSON.stringify({ ...factsIn(tab), ...Object.fromEntries(faces) });
    if (now === before) return;
    try { write(tab, FACTS_FILE, now); } catch (error) { warn("faces", `could not write ${FACTS_FILE}: ${String(error)}`); }
  };
  pi.events.on(FACTS, (data) => {
    const said = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
    if (said["version"] !== 1 || typeof said["by"] !== "string" || said["by"] === "" || typeof said["helper"] !== "object" || said["helper"] === null) return;
    faces.set(said["by"], said["helper"]);
    keepFaces();
  });

  /**
   * Tells the session, cx's or a helper's, of its cut jobs. The cards are marked told only once pi has the notice in the conversation's file: at once where the file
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
    const person = boardOf(context.cwd, helper);
    if (person === undefined) return;
    tab = join(person, TAB);
    if (helper !== undefined) whose = { runner: helper.agent, session: context.sessionManager.getSessionId() };
    try { mkdirSync(tab, { recursive: true }); } catch (error) { warn("tab", `could not make ${tab}: ${String(error)}`); }
    seen = context.sessionManager.getEntries().length;
    keepFaces();
    closeGone();
    // A new runtime holds no job: a card of its own still running is one the last runtime's end could not write. cx's own carry no
    // helper; a helper's are its session's alone.
    const entries = context.sessionManager.getEntries();
    const lost: Card[] = [];
    for (const card of cardsIn(tab)) {
      if (helper === undefined ? card.runner !== undefined : card.session !== whose.session) continue;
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
    const closing = running().map((one) => closed(one.card, entries, event.reason));
    live.clear();
    calls.clear();
    owed = [];
    for (const card of closing) {
      save(card);
      if (helper !== undefined && tab !== undefined) rmSync(stopFile(tab, card.file), { force: true });
    }
    ctx = undefined;
  });
}

export default function (pi: ExtensionAPI): void {
  backgroundCards(pi);
}
