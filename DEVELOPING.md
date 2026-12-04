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

- A kill, and the first of several jobs started in one turn to succeed, are recorded without waking cx and fire no hook another package hears. So while any job runs, the extension reads the conversation's new entries once a second. No timer runs when no job does.
- `bgN exited null` (a process ended by a signal) is read as failed. A watch's match (`bgN matched /…/`) and a held group (`bgN, bgM still running`) are not ends.
- `builds` names no version, and a box installs npm's latest. If the maker changes one of these forms, an end is missed and its row stays running until the next start marks it stopped. Nothing more is built for that case.
- The busy count is pi-background's own, `globalThis[Symbol.for("pi-background.running")]()`, added in 0.4.10 for other packages to wait on its jobs.

## The cards

- A card is `<board>/后台任务/command-<pid>-<bgN>-<start ms>.md`. pi-background's ids start again after a reload, so a card is keyed by its log's pid and id and by its start.
- Its front matter has one fact a line, each as JSON, as cx-schedule's cards do: `kind "command"`, `log`, `pid`, `job`, `command`, `start`, `status`, and once ended `exit` and `end`.
- `status` is one of:
  - `running`;
  - `exited` with its `exit`;
  - `killed`, for a stop by the seller, by a stopped turn or at the limit;
  - `failed`, for a command that did not start or ended by a signal;
  - `cut`, for a job its runtime's end stopped. A cut card adds `cause`, the `session_shutdown` reason (none where the box stopped without one), and `told`.
- **The board.** It is found as cx-schedule finds it: the one `CX_PERSON_FACTS` names, else the one person under `board/`. cx-schedule removes only its own `schedule-` cards, so these stand beside them.
- **Presses.** The page writes `press: "stop" | "remove"` into a card; the extension hears it by `fs.watch`.
  - A stop on a running card of this process sends `/bg kill bgN` through `pi.sendUserMessage(text, { expandPromptTemplates: true })`; pi runs pi-background's command handler and records no message. pi-background records the kill without waking cx.
  - A remove on an ended card deletes it.
  - Any other press is written back without it.
- Ended rows are not cleared by themselves. Each command over 120 s adds a row, likely a few a day; the seller removes them with ×.
- **Helpers.** Nothing is done in a helper's process (`PI_SUBAGENT_CHILD=1`), so a helper's jobs have no row.

## Limits

- The limit is the `timeout` on the `bash` call as the `tool_call` handlers left it (the box's own sets 1800 where cx wrote none), else 30 minutes. Every `bg_run` job's limit is 30 minutes, one with `wake_on` too, since a job in the background keeps the box on.
- It is counted from the command's `tool_call`, not from its move, and ends with `/bg kill`. The card ends `killed`, and a `cx-background.limit` message wakes cx (`triggerTurn`, `followUp`).
- pi-background moves a command at `min(timeout, 120)` seconds, so a command whose `timeout` is under 120 s moves at that timeout and is stopped at once, as pi's own bash stops it.

## A stopped turn

On `agent_end` whose last assistant message stopped `aborted`, each job that moved or started in that run is sent `/bg kill`. With no turn running pi fires no hook; the row's ■ serves.

## What a runtime's end loses

- pi-background aborts every running job at `session_shutdown` and reports none. The extension marks those cards `cut`, with the reason, `told: false`.
- At the next `session_start`, every card still `running` is cut (the runtime holds no job), and every cut card not yet told is told to cx at once in one `cx-background.lost` message, delivered `nextTurn`: cx reads it with the seller's next message, and no turn starts by itself.

## The work-in-hand key

- `ctx.ui.setWidget("comchatx.work/background", ["<n>"])` while pi-background's count is above zero, and cleared (`undefined`) when it falls to zero, at every `session_start` and at `session_shutdown`.
- The platform's steward sums the `comchatx.work/*` keys with helpers wherever it decides busy, and clears a person's keys when that person's session is replaced. If the clear sent during `session_shutdown` does not reach the steward, the next `session_start` clears it in the same pi.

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
