import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cardText, endOf, fileOf, LIMIT_SECONDS, limitOf, limitText, logKept, lostText, movedOf, personDir, readCard, type Card } from "../extensions/background-cards.js";
import { scratch } from "./pi.js";

// pi-background 0.4.10's three end forms and its move's wording: the English this package reads, pinned here and in the pi tests.
it("reads pi-background's end headline: exited with its code, killed, failed; a watch's match and a held group are not ends", () => {
  expect(endOf("bg2 exited 0 · 8s")).toEqual({ job: "bg2", status: "exited", exit: 0 });
  expect(endOf("bg12 exited 137 · 1h20m")).toEqual({ job: "bg12", status: "exited", exit: 137 });
  expect(endOf("bg3 killed · 12m30s")).toEqual({ job: "bg3", status: "killed" });
  expect(endOf("bg4 failed · 0s")).toEqual({ job: "bg4", status: "failed" });
  // A process ended by a signal exits with no code.
  expect(endOf("bg5 exited null · 2s")).toEqual({ job: "bg5", status: "failed" });
  expect(endOf("bg3 matched /ready/")).toBeUndefined();
  expect(endOf("bg1, bg2 still running")).toBeUndefined();
});

it("reads a moved bash result's job and log, and nothing from an ordinary result", () => {
  const moved = "Still running after 2m0s, so it moved to the background as bg7. You will be notified when it exits; check it with bg_status, or stop it with bg_kill if it shouldn't take this long.\nOutput so far:\n(no output)\nlog: /tmp/pi-bg/812-bg7.log";
  expect(movedOf(moved)).toEqual({ job: "bg7", log: "/tmp/pi-bg/812-bg7.log" });
  expect(movedOf("total 0\n")).toBeUndefined();
  expect(movedOf("moved to the background as bg7. but no log line")).toBeUndefined();
});

it("a card's facts are one JSON line each and read back as written, with the page's press", () => {
  const card: Card = { file: fileOf(812, "bg2", 1764844920000), log: "/tmp/pi-bg/812-bg2.log", pid: 812, job: "bg2", command: "python3 pull.py \"a: b\"\nnext", start: "2025-12-04T10:42:00.000Z", status: "exited", exit: 3, end: "2025-12-04T10:44:00.000Z" };
  expect(card.file).toBe("command-812-bg2-1764844920000.md");
  const text = cardText(card);
  expect(text).toBe('---\nkind: "command"\nlog: "/tmp/pi-bg/812-bg2.log"\npid: 812\njob: "bg2"\ncommand: "python3 pull.py \\"a: b\\"\\nnext"\nstart: "2025-12-04T10:42:00.000Z"\nstatus: "exited"\nexit: 3\nend: "2025-12-04T10:44:00.000Z"\n---\n');
  expect(readCard(card.file, text)).toEqual(card);
  expect(readCard(card.file, text.replace(/\n---\n$/, '\npress: "remove"\n---\n'))).toEqual({ ...card, press: "remove" });
  expect(readCard("schedule-x.md", '---\nkind: "task"\nid: "x"\n---\n')).toBeUndefined();
});

it("a limit is the timeout cx wrote, else thirty minutes", () => {
  expect(LIMIT_SECONDS).toBe(1800);
  expect(limitOf(undefined)).toBe(1800);
  expect(limitOf(7200)).toBe(7200);
  expect(limitOf(45)).toBe(45);
  expect(limitOf(0)).toBe(1800);
  expect(limitOf(undefined, 2)).toBe(2);
});

it("says each cause in what cx is told of a lost job, and the limit in minutes when it is whole", () => {
  const base = { file: "f", log: "/tmp/pi-bg/1-bg1.log", pid: 1, job: "bg1", command: "npm test\n--more", start: "2026-12-04T10:42:09.000Z", status: "cut" } as const;
  expect(lostText([{ ...base, cause: "new" }, { ...base, job: "bg2", cause: "quit" }], (card) => card.job === "bg1")).toBe([
    "Background job lost: bg1 (npm test), started 2026-12-04 10:42 UTC, was stopped when a new conversation was opened; it did not finish. Its output so far is in its log, until another background job reuses that path: /tmp/pi-bg/1-bg1.log",
    "Background job lost: bg2 (npm test), started 2026-12-04 10:42 UTC, was stopped when cx's computer was switched off; it did not finish. Its output is gone.",
  ].join("\n"));
  expect(lostText([{ ...base, cause: "resume" }])).toContain("was stopped when another conversation was opened;");
  expect(lostText([{ ...base, cause: "fork" }])).toContain("was stopped when the conversation was forked;");
  expect(limitText({ ...base, status: "killed" }, 1800)).toBe("Background job bg1 (npm test) was stopped at its time limit of 30 min (1800 s); it did not finish. Its last lines are in its log: /tmp/pi-bg/1-bg1.log");
});

it("finds the person's board as cx-schedule does: the one the computer names, else the one person under board/", () => {
  expect(personDir("/nowhere", "Their board directory is /tenant/board/ann/.")).toBe("/tenant/board/ann");
  const cwd = scratch();
  expect(personDir(cwd, undefined)).toBeUndefined();
  mkdirSync(join(cwd, "board", "seller"), { recursive: true });
  expect(personDir(cwd, undefined)).toBe(join(cwd, "board", "seller"));
  mkdirSync(join(cwd, "board", "other"));
  expect(personDir(cwd, undefined)).toBeUndefined();
});

it("a cut job's log is its own while it is there and not written since the cut; a log under another pid is not this process's to reuse", () => {
  const log = join(scratch(), "812-bg1.log");
  const cut = "2026-12-04T10:00:00.000Z";
  const card: Card = { file: "f", log, pid: 812, job: "bg1", command: "x", start: "2026-12-04T09:00:00.000Z", status: "cut", end: cut, cause: "reload", told: false };
  expect(logKept(card, 812)).toBe(false);
  writeFileSync(log, "partial\n[bg] killed\n");
  utimesSync(log, new Date(cut), new Date(Date.parse(cut) + 2000));
  expect(logKept(card, 812)).toBe(true);
  // A later job of the same process opened the same path.
  utimesSync(log, new Date(cut), new Date(Date.parse(cut) + 60_000));
  expect(logKept(card, 812)).toBe(false);
  const { end: _end, ...stopped } = card;
  expect(logKept(stopped, 812)).toBe(false);
  expect(logKept(stopped, 999)).toBe(true);
});
