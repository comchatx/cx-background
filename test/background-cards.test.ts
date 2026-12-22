import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cardText, closed, endOf, fileOf, LIMIT_SECONDS, limitOf, limitText, lostText, movedOf, personDir, readCard, type Card } from "../extensions/background-cards.js";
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

it("a card's facts are one JSON line each and read back as written; a field it does not know is not read", () => {
  const card: Card = { file: fileOf(812, "bg2", 1764844920000), log: "/tmp/pi-bg/812-bg2.log", pid: 812, job: "bg2", command: "python3 pull.py \"a: b\"\nnext", start: "2025-12-04T10:42:00.000Z", status: "exited", exit: 3, end: "2025-12-04T10:44:00.000Z" };
  expect(card.file).toBe("command-812-bg2-1764844920000.md");
  const text = cardText(card);
  expect(text).toBe('---\nkind: "command"\ntitle: "python3 pull.py \\"a: b\\"…"\nlog: "/tmp/pi-bg/812-bg2.log"\npid: 812\njob: "bg2"\ncommand: "python3 pull.py \\"a: b\\"\\nnext"\nstart: "2025-12-04T10:42:00.000Z"\nstatus: "exited"\nexit: 3\nend: "2025-12-04T10:44:00.000Z"\n---\n\nFailed, ended 2025-12-04 10:44 UTC\n');
  expect(readCard(card.file, text)).toEqual(card);
  expect(readCard(card.file, text.replace(/\n---\n/, '\npress: "remove"\n---\n'))).toEqual(card);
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

it("says each cause in what cx is told of a lost job, and nothing of its log or output; and the limit in minutes when it is whole", () => {
  const base = { file: "f", log: "/tmp/pi-bg/1-bg1.log", pid: 1, job: "bg1", command: "npm test\n--more", start: "2026-12-04T10:42:09.000Z", status: "cut" } as const;
  expect(lostText([{ ...base, cause: "new" }, { ...base, job: "bg2", cause: "quit" }, { ...base, job: "bg3" }])).toBe([
    "Background job lost: bg1 (npm test), started 2026-12-04 10:42 UTC, was stopped when a new conversation was opened; it did not finish.",
    "Background job lost: bg2 (npm test), started 2026-12-04 10:42 UTC, was stopped when cx's computer was switched off; it did not finish.",
    "Background job lost: bg3 (npm test), started 2026-12-04 10:42 UTC, was stopped when cx's computer stopped; it did not finish.",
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

it("a card no job runs is drawn by the first end recorded for its job at or after its start, else cut", () => {
  const card: Card = { file: fileOf(812, "bg1", Date.parse("2026-12-04T10:00:00.000Z")), log: "/tmp/pi-bg/812-bg1.log", pid: 812, job: "bg1", command: "sleep 15", start: "2026-12-04T10:00:00.000Z", status: "running" };
  const end = (headline: string, timestamp: string) => ({ type: "custom_message", customType: "background-job", details: { headline }, timestamp }) as never;
  // An earlier job's end under the same id, and another job's end, are not this card's.
  const entries = [end("bg1 killed · 3s", "2026-12-04T09:59:00.000Z"), end("bg2 exited 0 · 1s", "2026-12-04T10:00:05.000Z"), end("bg1 exited 2 · 9s", "2026-12-04T10:00:09.000Z")];
  expect(closed(card, entries, "reload")).toEqual({ ...card, status: "exited", exit: 2, end: "2026-12-04T10:00:09.000Z" });
  expect(closed(card, entries.slice(0, 2), "reload")).toEqual({ ...card, status: "cut", cause: "reload", told: false });
  expect(closed(card, [])).toEqual({ ...card, status: "cut", told: false });
});

it("a plain card's title is the command, cut to one line, and under it how it stands in the seller's language, its time in UTC said to be its start or its end", () => {
  const base: Card = { file: fileOf(812, "bg3", 1764844920000), log: "/tmp/pi-bg/812-bg3.log", pid: 812, job: "bg3", command: "sleep 5", start: "2025-12-04T10:42:00.000Z", status: "running" };
  const words = (card: Card, zh = true): string => cardText(card, zh).split("\n---\n")[1]!;
  const title = (card: Card): string => cardText(card).split("\n")[2]!;
  expect([title(base), words(base), words(base, false)]).toEqual(['title: "sleep 5"', "\n正在运行，开始于 2025-12-04 10:42 UTC\n", "\nRunning, started 2025-12-04 10:42 UTC\n"]);
  const end = "2025-12-04T10:47:00.000Z";
  const ended: Card[] = [{ ...base, status: "exited", exit: 0, end }, { ...base, status: "exited", exit: 1, end }, { ...base, status: "failed", end }, { ...base, status: "killed", end }, { ...base, status: "cut" }];
  expect(ended.map((one) => words(one, false).trim())).toEqual(["Done, ended 2025-12-04 10:47 UTC", "Failed, ended 2025-12-04 10:47 UTC", "Failed, ended 2025-12-04 10:47 UTC", "Stopped, ended 2025-12-04 10:47 UTC", "Stopped, started 2025-12-04 10:42 UTC"]);
  expect(ended.map((one) => words(one).trim())).toEqual(["已完成，结束于 2025-12-04 10:47 UTC", "失败，结束于 2025-12-04 10:47 UTC", "失败，结束于 2025-12-04 10:47 UTC", "已停止，结束于 2025-12-04 10:47 UTC", "已停止，开始于 2025-12-04 10:42 UTC"]);
  expect(title({ ...base, command: "x".repeat(100) })).toBe(`title: "${"x".repeat(80)}…"`);
  expect(title({ ...base, command: "make build\nmake test" })).toBe('title: "make build…"');
  expect(readCard(base.file, cardText({ ...base, command: "make build\nmake test" }))).toEqual({ ...base, command: "make build\nmake test" });
});
