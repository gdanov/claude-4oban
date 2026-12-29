# 4oban

A Claude Code plugin that makes the agent look again before it annoys you. It steps in at two moments:

- **Before the first change after each of your messages.** The agent has to quote your words that order the change, and your yes to a plan or the reason why nothing is left for you to choose. Two models outside the conversation check that, and hold the change against your own instruction files. Until it passes, edits, commits, installs and work handed to other agents are refused.
- **Before you see its closing message.** The plugin holds the message back once and asks the agent whether it did what you asked, which of your rules it broke, and about each sentence that guesses, hands work back to you or only offers it. You see the message the agent writes after that.

It contains none of your rules. It reads the instruction files Claude Code has loaded, such as `CLAUDE.md` and `.claude/rules/*.md`, and holds the agent to those.

## What it looks like

Both examples are made up.

A branch question. `CLAUDE.md` says "Ask me for a branch before you change code.", and the agent was about to edit on `main`:

```
You     Add a dark mode switch to the settings page.
Claude  Before I change anything: a new branch `dark-mode`, or another one?
```

A guess that became a check:

```
Held back   The export is probably slow because of the images.
You see     The export is slow because of the images: resizing them takes 41 of its 48 seconds.
```

## What it costs, sends and writes

- **Time and money.** About 4 seconds and $0.03 before the first change after a message, and about 8 seconds and $0.03 at the end of a turn that changed something, twice after a repair. At the end of each turn that used a tool the agent writes its message a second time. Closing messages appear when they are complete, they do not stream. The model calls use your session's own account and count towards its use.
- **Sent to models.** Claude Haiku 5.5 gets up to 30,000 characters of the conversation, and your instruction files one at a time. Claude Sonnet 5.6 gets the rules in your instruction files, what you typed and picked, the notes Claude Code keeps about you, one line per tool call of the agent, `git status` and the closing message. The plugin opens no other connection.
- **Written to disk.** A log per session in `~/.claude/4oban/`, and the rules found in your instruction files in `~/.claude/4oban/lists/`. Your prompts are not logged. The log does hold file paths, shell commands, sentences of the agent, its questions, rules from your instruction files and the models' reasons, and those can repeat your words. Nothing deletes the logs.
- **Keys.** What looks like a key, a token or a password is cut out of the texts before they are sent to a model, stored or logged. File paths and the lines of `git status` are sent as they are. A key is found by its shape, or by a name such as `password:`, `API_KEY=` or `--token` before it. Some get through: after `password:` a password of plain words or of fewer than 8 characters, a random string of 40 characters with no name before it, a UUID, a value in a table cell beside its name.

## What it needs

- **Claude Code.** Built and tested on 2.1.358. No other version has been tried.
- **Instruction files with rules in them.** Without any, there is nothing to hold a change or a turn against. What remains is the check of order and plan, and the questions about the closing message.
- **Somebody at the screen.** Do not use it in sessions nobody watches, such as loops, scheduled prompts and overnight runs. When one of your rules wants you asked, only your answer opens the way, and the work stops until you give it. That includes the cases in which the check is wrong.
- **macOS or Linux, and English.** It needs `sh` and `git`. It has run in real sessions on macOS; on Linux it has only been tried in short ones. The habits it looks for are English words and phrases.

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

## Before the first change

After each of your messages, changing calls are refused until the agent has called the tool `before_change` and the plugin has accepted the answer. Repeating the call or using another tool opens nothing. The tool takes:

- `order`: your exact words that order the change.
- `plan`: your exact words that approve a plan, or `small: ` and why nothing is left for you to choose.
- `change`: what the agent will change and where, in one line.

The plugin compares the quotes as plain words: case, spacing, markup and punctuation do not count. An order and an approval must be in a message you typed or an answer you picked in a question dialog, and an approval must come after something the agent wrote to you.

When the quotes are found, a small model reads the conversation and decides whether these words order this change, and whether you had seen a plan and said go, or the change leaves nothing for you to choose. A no goes back to the agent with its reason, and the agent answers you or shows a short plan and stops. After two refused claims the last verdict stands until you say something.

- Changing calls are `Edit`, `Write`, `NotebookEdit`, `Agent` and `Workflow`, and a Bash command with `git commit`, `git merge`, `git push`, `git rebase`, `sed -i` or a package install. The read-only agents `Explore`, `Plan` and `claude-code-guide` are not.
- Files that git ignores, and files in the session's scratch, drafts, temp, plan and memory folders, pass.
- After a plain go ("yes", "ok, do it", "do 1 and 2") and after you approved a plan in plan mode, only `change` is asked, and only the rules are checked.
- Nothing is refused in plan mode or in a subagent. Subagents get the rules that the last check found to apply, at the end of their prompt.
- When another Bash command changed files while changes are refused, its result carries the same questions. Nothing is undone.

### Your rules before the change

A larger model gets the demands of your instruction files, what you typed and picked, what the agent did in the turn, `git status`, and the change. It names the rules that the change would break if it were made now, or that want something to happen first. A finding goes back to the agent with the rule in the words of its file, the reason and what has to happen first. The agent cannot argue with it.

- When the first step is to ask you, the finding stands until you type a message, answer a dialog or approve a plan in plan mode. A question the agent asked earlier does not count, and the agent is told not to recommend the option your rule speaks against.
- Any other finding is checked again after a message of yours, and once the agent has done something.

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

No part stops silently. When a check fails or takes too long (10 seconds for order and plan, 20 for the rules), the change or the message goes through without it, one line per session says which part and why, and the log has it each time. Esc during a check is no failure, and accepts nothing.

## Prompts and heavy commands

- A prompt that reads as angry or confused gets a note for the agent beside it: start with the fix and no apology, or explain in at most four plain sentences. Your text is not changed.
- A Bash command that starts a whole test suite, a build of all packages or a load test is refused while the machine's 1-minute load is above twice its core count.

## Model calls

| Call | Model | When | Median |
|---|---|---|---|
| Order and plan | `claude-haiku-5-5` | before the first change after a message that is more than a go | under $0.001, 1.6 s |
| Rules before a change | `claude-sonnet-5-6` | together with the one above, after a plain go too, and again while a rule stands in the way and something new was said or done | $0.03, 4 s, the longest of 77 took 13 s |
| List of the demands in an instruction file | `claude-haiku-5-5` | once per version of the file, in the background | $0.003, 18 s |
| Rules after a turn | `claude-sonnet-5-6` | at the end of a turn with changes, and once more after a repair | $0.03, 8 s |

Medians of test runs, at API prices. Both checks of the rules cost more the longer your instruction files are.

Where something that looks like a key, a token or a password was cut out, the models read `[redacted]`. Hashes of 32 or more hex characters and names of 48 characters or more in one piece are cut out too.

The list of a file holds sentences of that file, word for word, and is kept across sessions, the newest 300 of them. Where `~/.claude` cannot be written, the lists are made anew in every session. Until a list is ready, each sentence of the file counts as a demand.

## Log

One JSON-lines file per session: `~/.claude/4oban/<sessionId>.jsonl`. Each line has `time`, `cwd`, `event` and `action`:

- `prompt`: the mood read from a prompt, not the prompt.
- `start`: changes that were refused, let through, or made by a script, with the reasons of the model.
- `rule`: each list of demands that was made, with its file; each check, how long it took, and each finding with the rule, the action and what came of it.
- `nudge` and `question`: the flagged sentences of a held message, whether the new one still has them, and the questions of each dialog, returned to the agent or shown to you.
- `bash`: heavy commands that were refused.

An action that ends in `-failed`, and `check-refused`, mean that a part of the plugin did not work, with the `reason`.

## Known limits

- **The check before a change misses about half.** In a small test, 15 cases with a breach and 15 without, two runs each, it stopped 15 of the 30 runs with a breach and none of the 30 without. It misses most beside uncommitted work, which it takes for agreed. What it lets through is looked at again after the turn.
- **The judge of order and plan can be wrong.** In a small test of 30 cases, three runs each, it accepted none of the 12 it should refuse, and refused five of the 18 it should accept in at least one run. The agent then shows you a plan you did not need.
- **A wrong finding that wants you asked costs you a question.** Nothing else settles it.
- One accepted answer opens the way for all changes until you say something, also for changes the agent did not name.
- The check after a turn sees one line per call, not what a file says after an edit, and not the calls of a subagent, only what they left in the repository.
- Only prompts typed in the terminal or sent over Remote Control count as yours. After prompts from `claude -p` or the Agent SDK no change is refused. Closing messages are held there too.
- Whether a finding wants you asked, and whether a message already asks it, is decided by English words.
- An instruction file that Claude Code loads later, for one folder or one kind of file, is checked only once it is loaded.
- After a compaction and in a resumed session, an order that is not found passes the comparison, and the judge is told so.
- A change made by a script or a redirect is seen before you hear of it, but only after it ran, and only inside a git repository. One made by a background command or an MCP tool is not seen by the questions before a change.
- The load check looks at the machine Claude Code runs on, not at one a command reaches over SSH, and not into script files.

## Development

`bun run gate` runs `claude plugin validate`, `claude plugin test` and `tsc`. The API types `tsc` reads (`.claude-plugin/types/`) are written by Claude Code the first time it loads the plugin from this folder (`claude --plugin-dir .`), and stay out of git.

## License

[MIT](LICENSE)
