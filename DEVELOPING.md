# Developing cx-background

What a seller reads is `README.md`, which npm and the Plugins page show. This page is for whoever works on the package.

A [pi](https://pi.dev) package for commands that run on in the background in a [ComChatX](https://comchatx.com) box, run by [`pi-background`](https://www.npmjs.com/package/pi-background). It runs no job itself and carries no copy of pi-background: it needs it, and `@comchatx/cx-schedule`, whose page on the board draws its rows.

It is one skill, and one extension that writes the rows' cards, keeps each job to its limit, and says what was lost.

## What it reads of pi-background

pi-background reports in English, and the extension reads three of its forms. Each is pinned by a test against the version in `devDependencies` (0.4.10):

| What | pi-background's words | Read at |
|---|---|---|
| A bash command moved | the result's text `… moved to the background as bgN. …`, ending `log: <path>`; not an error, no `structuredContent` | `tool_result` |
| A `bg_run` job started | the result's `details: { id, log }` | `tool_result` |
| A job ended | a `background-job` custom message whose `details.headline` is `bgN exited C · …`, `bgN killed · …` or `bgN failed · …` | the conversation's entries |

At a moved command's `tool_result` the extension answers with `details: { ...details, "comchatx.work": { running: "bgN" } }` (`MARK`): the record says the command runs on, and the page draws no time on that step. pi's model connectors send no `details`, so cx reads the same words. The mark names no package: any package whose tool returns while its work runs on can put `"comchatx.work": { running: <its id> }` in that result's `details` for the page to read it the same way.

- A kill, and the first of several jobs started in one turn to succeed, are recorded without waking cx and fire no hook another package hears. So for as long as any card of this process is drawn running, the extension reads the conversation's new entries once a second, and it stops when none is. pi holds a report back while a turn streams, so the reader is still there when it lands. A row whose end never comes in a form the extension reads keeps the reader going until the next start cuts it.
- `bgN exited null` (a process ended by a signal) is read as failed. A watch's match (`bgN matched /…/`) and a held group (`bgN, bgM still running`) are not ends.
- `builds` names no version, and a box installs npm's latest. If the maker changes one of these forms, an end is missed and its row stays running until the next start marks it stopped. Nothing more is built for that case.
- The busy count is pi-background's own, `globalThis[Symbol.for("pi-background.running")]()`, added in 0.4.10 for other packages to wait on its jobs. It is never derived from the cards. A pi-background older than 0.4.10 gives no count, and then no key is held.

## One truth

pi-background's state in this process is the truth of a job; a card is its drawing. At a job's start the limit's timer and the count are installed before its card is written; at its end, and at `session_shutdown`, the count and the cleanup come first. A card write that fails is logged once (`cx-background: could not write …`) and changes only the drawing; the card's next write mends it. No second job list is kept and no write is retried.

## The cards

- A card is `<board>/background-tasks/command-<pid>-<bgN>-<start ms>.md`, in the folder `@comchatx/cx-schedule` declares for the tab; its name was `后台任务` before 0.2.0. This package moves nothing: cx-schedule takes the old folder in at each session start, this package's cards with it.
- A card carries its own words, for a board that draws the file without cx-schedule's page: the front matter's `title` is the command's first line, cut at 80 characters, with … where anything was left out; under the front matter, one line of how it stands, `YYYY-MM-DD HH:MM UTC` then 正在运行 / Running (from its start), 已完成 / Done, 失败 / Failed or 已停止 / Stopped (from its end), cx-schedule's page's words in both its languages, since the extension does not know the seller's. The page reads the front matter alone, as before.
- With this package updated and cx-schedule not, the rows go to `background-tasks/`, which the board draws as a tab of its own with no page, and the 后台任务 page shows no command rows until cx-schedule updates; with cx-schedule updated and this package not, the rows go to `后台任务/`, a tab of that name, and the next session start takes them in. The two are best released together. Nothing is lost either way. pi-background's ids start again after a reload, so a card is keyed by its log's pid and id and by its start.
- Its front matter has one fact a line, each as JSON, as cx-schedule's cards do: `kind "command"`, `log`, `pid`, `job`, `command`, `start`, `status`, and once ended `exit` and `end`.
- `status` is one of:
  - `running`;
  - `exited` with its `exit`;
  - `killed`, for a stop by the seller, by a stopped turn or at the limit;
  - `failed`, for a command that did not start or ended by a signal;
  - `cut`, for a job its runtime's end stopped. A cut card adds `cause`, the `session_shutdown` reason (none where the box stopped without a shutdown), and `told`. The page draws a cut row with its start only.
- **The board.** It is found as cx-schedule finds it: the one `CX_PERSON_FACTS` names, else the one person under `board/`. cx-schedule removes only its own `schedule-` cards, so these stand beside them.
- **The keys.** The page's keys call pi's commands through the platform's `cxBoard.command(name, text)`, which runs a command a package declares on the person's own pi, with no message and nothing in the chat, and answers `handled` or a refusal. The page is cx-schedule's, so cx-schedule's `comchatx.board.commands` lists the names; this package declares none. No file carries a press, and nothing here reads one.
  - ■ calls pi-background's own `/bg kill <bgN>`. pi-background answers an id that is gone or already ended with a notice that is no error (`No background job …`, `bgN already killed`), so the platform answers `handled`, and the card already reads, or soon reads, ended. ■ sends the bare id and checks no row key: a ■ pressed on a page not yet redrawn after a reload, once a new job has taken that id, stops the new job.
  - × calls this package's own `/cx-background remove <pid>-<bgN>-<start ms>`: the row's key, as its card's file name carries it, since a job's id alone starts again after a reload. It removes that card where no job of that card is running in this process. On a running one, or on words that are no key, it says an error notice, which the platform answers the page as not done; a row already gone is done. It is bounded by the `command-` file names of this package's cards and by this process's own records of its jobs, not by proof that a card ended: it refuses only a job running in this process, and removes any other card of that key, a `running` card another process wrote included.
  - Where the platform has no `cxBoard.command`, the page draws no key, and the cards stay.
- **Fail closed.** Before the limit's or a stopped turn's `/bg kill`, `/bg` is checked to be a registered extension command (`pi.getCommands()`). Where it is not, nothing is sent, since pi would take the text as the seller's message. The platform makes the same check for a page's command (`not_registered`).
- Ended rows are not cleared by themselves. Each command over 120 s adds a row, likely a few a day; the seller removes them with ×.
- **Helpers.** The extension runs in a helper's pi (`PI_SUBAGENT_CHILD=1`) as in cx's: `extensions/background-cards.ts` says how its card, its ■ and its board differ (`helperOf`, `boardOf`, `stopFile`, `closeGone`), and `test/helper.pi.test.ts` holds them.

## Limits

- The limit is the `timeout` on the `bash` call as the `tool_call` handlers left it (the box's own sets 1800 where cx wrote none), else 30 minutes. Every `bg_run` job's limit is 30 minutes, one with `wake_on` too, since a job in the background keeps the box on.
- It is counted from the command's `tool_call`, not from its move, and ends with `/bg kill`. A limit past Node's longest timer (about 24.8 days) is held to that timer rather than firing at once. The card ends `killed`, and a `cx-background.limit` message wakes cx (`triggerTurn`, `followUp`).
- pi-background moves a command at `min(timeout, 120)` seconds, so a command whose `timeout` is under 120 s moves at that timeout and is stopped at once. Unlike pi's own bash, the call does not return a timeout error: it returns an ordinary moved result with the job's id, and a killed report and a limit message follow.

## A stopped turn

On `agent_end` whose last assistant message stopped `aborted`, each job that moved or started in that run is sent `/bg kill`. With no turn running pi fires no hook; the row's ■ serves.

## What a runtime's end loses

- pi-background aborts every running job at `session_shutdown` and reports none. First the extension draws every end pi has already recorded in the conversation and the reader has not yet drawn, a stop by ■ just before a reload among them, so a job pi recorded as killed, exited or failed is drawn with that end, not cut. A limit's stop drawn there goes without the limit message, since no turn can start in a runtime that is ending; pi-background's own record of the kill is in the conversation. pi-background records a kill only once the job's log has closed, so a command stopped at its limit whose report has not landed when a reload comes is drawn `cut`, and cx is told it was lost to the reload. Then it marks only the cards with no recorded end `cut`, with the reason, `told: false`.
- A start draws the same way, by the same function (`closed`), a card still `running` that the last runtime's end could not write: the first end pi-background recorded in this conversation for that card's job, at or after the card's start, else `cut`. It reads the conversation through pi's own `sessionManager.getEntries()`.
  - After a new conversation, a resume or a fork, the record is in the earlier conversation's file. pi names that file (`previousSessionFile` on the start event), but the package deliberately reads only the conversation it starts in, so where that conversation does not carry the end, such a card is drawn `cut` and told as lost; a fork may carry it. This needs the runtime's end to fail to write the card; it is a fact, and nothing is built for it.
  - An id pi-background reused after a reload can lend a later job's end to an earlier card still `running`, where two writes failed.
- At the next `session_start`, a card still `running` is drawn as above and cut only where no end is recorded (the runtime holds no job), and every cut card not yet told is told to cx in one `cx-background.lost` message, by `pi.sendMessage` with no turn: pi, idle at a start, appends it to the conversation at once, and cx reads it with the seller's next message.
- **Told only once pi has it on disk.** pi writes a conversation's file only once it holds a user or an assistant message (`SessionManager._persist`, pi 1.7.0). Where the file exists, the notice is in it when the call returns, and the cards are marked told then. Where it does not yet, the cards stay owed until the first `turn_end` (or `agent_end`) that finds the file written. pi runs a message's hooks before it writes the message, so the seller's own `message_end` is too early. A replacement before that tells again in the next runtime, and the unwritten notice was never on disk. An in-memory session, which has no file, is marked at once.
- **At least once.** If the mark cannot be written after the notice is on disk, the next start tells it again, and cx reads one sentence twice. That is a ruled fact, and nothing is built for it.
- **Twice after a reload before the first message.** In a conversation pi has not yet written, a reload before the seller's first message keeps the first notice in pi's memory and adds a second one, and pi writes both at the first message, so cx reads the same words twice. Nothing is missing; this is a fact, and nothing is built for it.
- **No word about the log.** A moved command's id starts again after a reload, so a later moved job of the same process writes the same log path, and nothing tells whose bytes a log holds. The notice says the job was cut and names no log, and makes no claim about its output. No log is copied.

## The work-in-hand key

- `ctx.ui.setWidget("comchatx.work/background", ["<n>"])` while pi-background's count is above zero, and cleared (`undefined`) when it falls to zero. It is read again at every `session_start`, and cleared at `session_shutdown`.
- The platform's steward sums the `comchatx.work/*` keys with helpers wherever it decides busy, and clears a person's keys when that person's session is replaced. If the clear sent during `session_shutdown` does not reach the steward, the next `session_start` clears it in the same pi. A pi that dies without a shutdown sends no clear, so the platform discards that runtime's key.

## Tests

- `test/first.pi.test.ts` holds the two facts the extension stands on under the pinned pi: a moved bash result with no `structuredContent` is taken as an ordinary result, and `/bg kill` sent from an extension stops a job with no model call.
- `test/background.pi.test.ts` runs pi 1.7.0 in-process on a scripted model with pi-background 0.4.10 and the extension, bound as the box binds it (`mode: "rpc"`). In pi's default `print` mode, pi-background holds the turn until its jobs end.
- A command with no `timeout` moves only after 120 s, so the tests move one through pi-background's own move table, `Symbol.for("pi-background.movable")`, the road its move key takes.

## Install

```bash
pi install -l npm:@comchatx/cx-background
pi install -l npm:pi-background
```

Run in `/tenant`; without `-l` the install is gone at the box's next start. On ComChatX, a seller installs it from the Plugins page, which installs what it builds on with it.

## Develop

```bash
npm ci
npm run typecheck
npm test
```

## Release

A tag `v<version>` on `main`, the version in `package.json`, runs `.github/workflows/release.yml`, which publishes through npm trusted publishing. WRITING-A-PACKAGE.md, "Shipping it", gives the steps before the first release.
