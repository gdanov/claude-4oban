# 4oban

<img src=".claude-plugin/icon.png" width="180" alt="The 4oban logo: a red-faced shepherd with a fleece hat and a huge moustache, roaring">

A Claude Code plugin that makes the agent look again before it annoys you. It asks questions at three moments:

- **With each of your messages.** Did you order a change? Have you seen a plan, or is nothing left for you to choose? What do your rules want to happen first?
- **At the first change after each of your messages.** A model outside the conversation holds the change against your own instruction files. The change runs. When one of your rules speaks against it, the agent reads that right after and is asked to put it right.
- **Before you see its closing message.** The plugin holds the message back once and asks the agent whether it did what you asked, which of your rules it broke, and about each sentence that guesses, hands work back to you or only offers it. You see the message the agent writes after that.

It nags, it does not enforce: it refuses no change and no command, and the agent can still get it wrong.

It contains none of your rules. It reads the instruction files Claude Code has loaded, such as `CLAUDE.md` and `.claude/rules/*.md`, and reminds the agent of those.

## What it looks like

Both examples are made up.

A branch question. `CLAUDE.md` says "Ask me for a branch before you change code.", and the agent has just edited on `main`:

```
You                Add a dark mode switch to the settings page.
The agent reads    "Ask me for a branch before you change code." speaks against this change. Put that right now.
You see            The switch is in settings.ts, not committed. A new branch `dark-mode` for it, or keep it here?
```

A guess that became a check:

```
Held back   The export is probably slow because of the images.
You see     The export is slow because of the images: resizing them takes 41 of its 48 seconds.
```

## What it costs, sends and writes

- **Time and money.** About 4 seconds and $0.03 at the first change after a message, and 4 to 8 seconds and $0.03 at the end of a turn that changed something, twice after a repair. At the end of each turn that used a tool the agent writes its message a second time. Closing messages appear when they are complete, they do not stream. The model calls use your session's own account and count towards its use.
- **Sent to models.** Claude Haiku 5.5 gets your instruction files, one at a time. Claude Sonnet 5.6 gets the rules in your instruction files, what you typed and picked, the notes Claude Code keeps about you, one line per tool call of the agent and the closing message. The plugin opens no other connection.
- **Written to disk.** A log per session in `~/.claude/4oban/`, and the rules found in your instruction files in `~/.claude/4oban/lists/`. Your prompts are not logged. The log does hold file paths, shell commands, sentences of the agent, its questions, rules from your instruction files and the models' reasons, and those can repeat your words. Nothing deletes the logs.
- **Keys.** What looks like a key, a token or a password is cut out of the texts before they are sent to a model, stored or logged. File paths are sent as they are. A key is found by its shape, or by a name such as `password:`, `API_KEY=` or `--token` before it. Some get through: after `password:` a password of plain words or of fewer than 8 characters, a random string of 40 characters with no name before it, a UUID, a value in a table cell beside its name.

## What it needs

- **Claude Code.** Built and tested on 2.1.358. No other version has been tried. The plugin starts no programs and needs none.
- **Instruction files with rules in them.** Without any, there is nothing to hold a change or a turn against. What remains is the questions beside your messages and about the closing message.
- **Sessions in English.** Guesses, work left to you and open offers are found by English keywords such as "probably" or "want me to". In another language they are not flagged.
- **Somebody at the screen.** Do not use it in sessions nobody watches, such as loops, scheduled prompts and overnight runs. When one of your rules wants you asked, the agent is told to ask you and to wait for your answer.
- **macOS or Linux.** On Linux it has only been tested in short sessions. Windows has not been tried.

## Install, pause, remove

At the prompt of a session:

```
/plugin install 4oban --marketplace gdanov/claude-4oban
```

Answer `y` to add the marketplace, then pick a scope. In a shell:

```sh
claude plugin install 4oban --marketplace gdanov/claude-4oban
```

In the desktop app: + next to the prompt box, Plugins, Add marketplace with `gdanov/claude-4oban`, then Add plugin.

Pause it and take it up again, for sessions that start afterwards and for a running one after `/reload-plugins`:

```sh
claude plugin disable 4oban@4oban-marketplace
claude plugin enable 4oban@4oban-marketplace
```

Update it, and restart running sessions after that:

```sh
claude plugin update 4oban@4oban-marketplace
```

Remove it, with its logs and its stored lists of rules:

```sh
claude plugin uninstall 4oban@4oban-marketplace
claude plugin marketplace remove 4oban-marketplace
rm -r ~/.claude/4oban
```

To try it in one session without installing it, clone the repository and start `claude --plugin-dir <path to the clone>`.

## Beside your messages

Each message you type brings the agent three questions to ask itself before its first change: whether your words order it, whether you have seen its plan or nothing is left for you to choose, and what your rules want to happen first. After a plain go ("yes", "ok, do it", "do 1 and 2") only the last one comes. A message that reads like a question is named as one. In plan mode nothing is added.

A message that reads as angry or confused brings a note as well: start with the fix and no apology, or explain in at most four plain sentences. Your text is not changed.

## At the first change

A larger model gets the demands of your instruction files, what you typed and picked, what the agent did in the turn, and the change. It names the rules that speak against the change as it is made now, or that want something to happen first. The change then runs like any other. When something was found, the agent reads beside the result which rule it is, in the words of its file, the reason and what had to come first, and is asked to put it right before it changes anything else, without losing work.

- When what had to come first is to ask you, the agent is told to ask now, to wait for your answer, and not to recommend the option your rule speaks against. Its question dialogs then go to you at once.
- A change is a call of `Edit`, `Write`, `NotebookEdit`, `Agent` or `Workflow`, and a Bash command with `git commit`, `git merge`, `git push`, `git rebase`, `sed -i`, `cp`, `mv`, `rm`, `tee`, `touch`, a package install or output that goes into a file. The read-only agents `Explore`, `Plan` and `claude-code-guide` are not.
- Files in the session's scratch, drafts, plan and memory folders and in folders named `tmp`, `temp`, `.tmp` or `.temp` do not count.
- Only the first change after each of your messages is looked at, and none in plan mode or in a subagent. Subagents get the rules that the last check found to apply, at the end of their prompt.

## Before you see the message

A message that ends a turn of the main session is held back when the turn used a tool or the message has a flagged sentence. The agent gets one round of questions, writes the message again, and you see only that one. The questions are:

1. Whether it did what you asked, all of it and nothing else.
2. The rules it broke, when a check found some: each in the words of its file, with the action that broke it and the repair.
3. The flagged sentences: guesses and skipped checks, work left to you, and permission questions, offers or open work. At most six, found by English keywords. Sentences about waiting are not flagged while something is running.

The rules are checked when the turn changed a file or ran a command or an MCP tool that Claude Code does not mark as reading only. After the repair the check runs once more. What it still finds stands in one line above the message: the rule and the action that broke it. An agent that thinks a finding is wrong can say why, and the second check weighs it, but a finding whose repair is to ask you is settled only by asking you.

If the turn ends without a new message, for example after Esc, you see the held one.

The first question dialog in a turn is returned to the agent once, unless one of your rules wants you asked: what the conversation, your rules or the code settle, the agent decides itself; what only you can know, it asks again. In plan mode and in subagents dialogs are left alone.

## On screen

The status line says when a check runs. The rows of the plugin's own steps are hidden until you expand the transcript.

No part stops silently. When a check fails or takes longer than 20 seconds, the change or the message goes through without it, one line per session says which part and why, and the log has it each time. Esc during a check is no failure.

## Heavy commands

A Bash command that starts a whole test suite, a build of all packages or a load test runs, and the agent reads beside its result that others may share the CPU: next time only what its change touches, with few workers, one at a time.

## Model calls

| Call | Model | When | Cost and time |
|---|---|---|---|
| Rules at the first change | `claude-sonnet-5-6` | at the first change after each of your messages | $0.03, 4 s, at times up to 14 s |
| List of the demands in an instruction file | `claude-haiku-5-5` | once per version of the file, in the background | $0.003, 2 to 18 s |
| Rules after a turn | `claude-sonnet-5-6` | at the end of a turn with changes, and once more after a repair | $0.03, 4 to 8 s, at times up to 15 s |

Typical values of test runs, at API prices. Both checks of the rules cost more the longer your instruction files are.

Where something that looks like a key, a token or a password was cut out, the models read `[redacted]`. Hashes of 32 or more hex characters and names of 48 characters or more in one piece are cut out too.

The list of a file holds sentences of that file, word for word, and is kept across sessions, the newest 300 of them. Where `~/.claude` cannot be written, the lists are made anew in every session. Until a list is ready, each sentence of the file counts as a demand.

## Log

One JSON-lines file per session: `~/.claude/4oban/<sessionId>.jsonl`. Each line has `time`, `cwd`, `event` and `action`:

- `prompt`: the mood read from a prompt, not the prompt.
- `rule`: each list of demands that was made, with its file; each check, how long it took, and each finding with the rule, the action and what came of it.
- `nudge` and `question`: the flagged sentences of a held message, whether the new one still has them, and the questions of each dialog, returned to the agent or shown to you.
- `bash`: that a heavy command brought the reminder.

An action that ends in `-failed`, and `check-refused`, mean that a part of the plugin did not work, with the `reason`.

## Known limits

- **It prevents nothing.** The agent reads about a rule after its first change was made. A push, a sent message or a deleted file is not taken back by that. For what must never happen, use the permission rules of Claude Code.
- **The checks miss broken rules, and find some that are not broken.** How often has not been measured.
- After the first change, further changes in the same turn are looked at only at its end.
- The plugin does not look at the repository. It does not know the branch, and neither does the model, unless a command or a message names it.
- A first change made by a script, a background command or an MCP tool is not looked at when it is made, only at the end of the turn.
- The check after a turn sees one line per call, not what a file says after an edit, and not the calls of a subagent.
- Only prompts typed in the terminal or sent over Remote Control count as yours. Prompts from `claude -p` or the Agent SDK bring no questions, and no check at the first change. Closing messages are held there too.
- Whether a finding wants you asked, and whether a message already asks it, is decided by English words.
- An instruction file that Claude Code loads later, for one folder or one kind of file, is checked only once it is loaded.
- Heavy commands are found by the words of the command. The plugin does not measure the load and does not look into script files.

## Development

`bun run gate` runs `claude plugin validate`, `claude plugin test` and `tsc`. The API types `tsc` reads (`.claude-plugin/types/`) are written by Claude Code the first time it loads the plugin from this folder (`claude --plugin-dir .`), and stay out of git.

## License

[MIT](LICENSE)
