# Changelog

## 0.3.2

- The skill calls cx's computer that, and no longer "the box", and says that it is in the cloud and not the seller's own.

## 0.3.1

- What 0.3.0 says; 0.3.0 was not released, since one of its tests failed on a computer up for less than a minute.

## 0.3.0

- A background command a helper starts has its row on the 后台任务 page, with the helper's name and face (`runner`, `who`), on its asker's board. It keeps the same time limit, and the helper is told when it reaches it or was lost. Before, a helper's commands were listed nowhere, had no limit and were not told.
- `/cx-background stop <key>` stops a helper's job from cx's pi, for the row's ■: a helper's jobs are numbered in its own pi, so `/bg kill bg1` would stop cx's. `remove` refuses a helper's job still running.
- A helper's job stops when the helper's work ends. Its card says stopped; where the helper's pi ended without a word, cx's next start or turn marks it so.
- A helper's card is `command-<pid>-<bgN>-<start ms>-helper.md`. It needs cx-schedule 0.13.0 to be drawn; an older one leaves it out.
- A card's own line, for a board without the 后台任务 page, is in one language, the one the seller writes to cx in, and says whether its time is the start or the end: 「正在运行，开始于 2026-12-22 01:41 UTC」, "Done, ended 2026-12-22 01:43 UTC". A card written before keeps its line until it is next written.

## 0.2.2

- A background command's card says, on its own, what it is: its title is the command, on one line, and under it how it stands with its time in UTC, 「正在运行 / Running」, 「已完成 / Done」, 「失败 / Failed」 or 「已停止 / Stopped」, as the 后台任务 page says them. The page draws the card as before. Cards written before this version are left as they are.

## 0.2.1

- A command that has moved to the background is marked as still running in the conversation's record, so the chat can stop showing its card as finished. What cx reads is unchanged.

## 0.2.0

- The command rows are written in `background-tasks/`, the folder `@comchatx/cx-schedule` 0.8.0 declares for the tab 后台任务 / Background tasks, in place of `后台任务/`. cx-schedule takes the rows of the old folder in at each session start.

## 0.1.2

- Templates the Plugins page draws under Try it: `backup-files`, `resize-images` in `prompts/`, each one task in the seller's words, its Chinese in `comchatx.prompts`.

## 0.1.1

- No change to the plugin; first release from the repository's workflow.

## 0.1.0

- A new extension, `extensions/background-cards.ts`, writes one card a background job in the board's tab 后台任务, which `@comchatx/cx-schedule` draws under 后台命令. A job is a `bash` command that `pi-background` moved to the background, or a `bg_run` job. A card carries the command, when it started, how it ended and when.
- The page's keys call pi's commands through the platform's `cxBoard.command`: the stop key (■) pi-background's own `/bg kill <id>`, the remove key (×) this package's `/cx-background remove <key>`, which removes an ended row and refuses a running one. pi runs each as a command, recording no message.
- Each job stops at its time limit, counted from the command's start: the `timeout` written on the `bash` call, else 30 minutes; every `bg_run` job at 30 minutes. cx is told and woken when a job stops at its limit.
- A turn the seller stops stops the jobs that moved or started in it.
- A job a reload, a new conversation or the box's stop cut short is told to cx in a message put into the conversation with no turn, read with the seller's next message; its row shows it stopped. The message names no log, since a later job may write the same path; it may arrive twice where its mark could not be written.
- While a job runs, the extension sets the platform's work-in-hand key `comchatx.work/background` to pi-background's own count of running jobs, so the box stays on and the steward's own reloads wait.
- A job's count and limit never wait on its card: a card that cannot be written changes only the drawing. Nothing is sent where pi-background's `/bg` is not registered.
- The skill `cx-background` says each job's limit, what the seller sees and can stop, and what ends a running job.
