---
name: cx-background
description: "Commands that run on in the background in cx's computer (cx 的电脑), in the cloud and not the seller's own - a long download, build, report pull or test run: a bash command still running after 120 s, or a `bg_run` job - run by `pi-background`, which cx-background needs; what its own words miss here: each job's time limit, what the seller sees and can stop, and what a reload or a new conversation does to a running job. cx-background needs `pi-background`: where no `bg_run` tool is there, it is not installed, and the seller installs it in Plugins, which installs it with cx-background. cx-background installs from Plugins, or with `pi install -l npm:@comchatx/cx-background` run in /tenant (without -l it is gone at cx's computer's next start)."
---

## Each job's time limit

- A job in the background stops at its time limit, counted from the moment the command started, not from its move: the `timeout` written on the `bash` call, else 30 minutes.
- A `bg_run` job stops at 30 minutes, one started with `wake_on` too.
- A `bash` call whose `timeout` is under 120 s moves to the background at that timeout and is stopped at once. The call returns no timeout error: it returns as moved, with the job's id, and a report of the stop and a limit message follow.
- The road to a longer job is `bash` with its own `timeout`, such as `7200` for two hours: it moves after 120 s and runs until that time.
- A job stopped at its limit is reported in a message that wakes cx, naming the job, the limit and its log. pi-background itself reports a stopped job without waking cx.
- A running job keeps cx's computer awake, and awake time is billed.

## What the seller sees

- Each job is a row on the board's tab 后台任务 (Background tasks), under 后台命令 (Background commands): the command, when it started, and how long it ran. The marks are: running, done, failed, stopped.
- The seller can stop a running job there (■), and remove an ended row (×). A stop the seller makes reaches cx as pi-background's own "killed" report, without waking cx.
- When the seller stops a turn, the jobs that moved to the background or started in that turn stop with it.

## What ends a running job

- Reloading pi, opening a new conversation, opening another one, forking, or cx's computer switching off stops every running job. pi-background reports none of these stops.
- At the next start, a message is put into the conversation without starting a turn, so cx reads it with the seller's next message: `Background job lost: bg2 (…), started …, was stopped when …; it did not finish.` Each such row shows as stopped, with its start time only. The same message may arrive twice.
- Job ids start again from `bg1` after a reload, so an id in an old message may name another job now, and a log path in an old message may hold another job's output.

## Logs

- Each job's log is at the path its report gives, under the system's temporary directory (`/tmp/pi-bg/`, unless `TMPDIR` names another). That is outside /tenant, so the log is gone at cx's computer's next start; only what is in /tenant outlasts it.

## Helpers

- A helper's jobs show on the page too, with the helper's face, and keep the same time limits. The seller can stop and remove them there.
- A helper's running job stops the moment the helper's work ends, and does not finish. That helper is told if its work goes on; cx is not told.
