# 4oban

<img src=".claude-plugin/icon.png" width="180" alt="The 4oban logo: a red-faced shepherd with a fleece hat and a huge moustache, roaring">

A Claude Code plugin that makes the agent look again before it annoys you. It asks questions at three moments:

- **With each of your messages.** Did you order a change? Have you seen a plan, or is nothing left for you to choose? What do your rules want to happen first?
- **At the first change after each of your messages.** A model outside the conversation holds the change against your own instruction files. The change runs. When one of your rules speaks against it, the agent reads that right after and is asked to put it right.
- **Before you see its closing message.** The plugin holds the message back once and asks the agent whether it did what you asked, which of your rules it broke, and about each sentence that guesses, hands work back to you or only offers it. You see the message the agent writes after that.

When a step of the work is over and the conversation has grown long, it also tells the agent what speaks for compacting, and gives it a tool for that.

It nags, it does not enforce: it refuses no change and no command, and the agent can still get it wrong. For what must never happen, use the permission rules of Claude Code.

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

- **Time and money.** A check of the rules takes about 5 seconds, at times up to 15, and costs about $0.03 at API prices, more with long instruction files. It runs at the first change after a message, at the end of a turn that changed something, and once more after a repair. Reading how a message of yours sounds delays the agent by one to two seconds, and searching a closing message takes about as long; each costs less than $0.001. Listing the rules of an instruction file costs about $0.003, once per version of the file. The calls use your session's own account and count towards its use. The agent also writes nearly every closing message twice, and they appear when they are complete, they do not stream. The advice to compact makes no model call; a compaction costs what `/compact` costs.
- **Sent to models.** Claude Haiku 5.5 gets your instruction files, one at a time, each message you type with the end of the agent's message before it, and each closing message with your message before it. Claude Sonnet 5.6 gets the rules in them, what you typed and picked, the end of the agent's message you replied to, the notes Claude Code keeps about you, the names of the files the agent read, one line per tool call, the closing message and the agent's objections to a finding. The plugin opens no other connection.
- **Written to disk.** A log per session, `~/.claude/4oban/<sessionId>.jsonl`, the rules found in your instruction files, in `~/.claude/4oban/lists/`, and three token counts of the last compaction, in the store Claude Code keeps for the plugin. Your prompts are not logged, only how each one sounded (annoyed, confused or calm) and what it asked for (a go, an answer or work). The log does hold file paths, shell commands, sentences of the agent, its questions, rules from your instruction files and the models' reasons, and those can repeat your words. To show whether compacting helps the agent keep to your rules, it has the size of the conversation at every check, whether each checked turn broke a rule, and for every compaction who started it, the size before and after, and how many of the turns since the last one broke a rule. An action that ends in `-failed` means that a part of the plugin did not work. Nothing deletes the logs.
- **Keys.** What looks like a key, a token or a password is cut out of the texts before they are sent to a model, stored or logged. File paths are sent as they are. A key is found by its shape, or by a name such as `password:`, `API_KEY=` or `--token` before it. Some get through: after `password:` a password of plain words or of fewer than 8 characters, a random string of 40 characters with no name before it, a UUID, a value in a table cell beside its name.

## What it needs

- **Claude Code.** Built and tested on 2.1.358. No other version has been tried.
- **Instruction files with rules in them.** Without any, only the questions beside your messages and about the closing message remain.
- **Sessions in English.** Other languages are hardly tested. Whether the agent has asked what a rule wants asked is found by the words the question shares with the rule, so both have to be in the same language.
- **Somebody at the screen.** Do not use it in sessions nobody watches, such as loops, scheduled prompts and overnight runs. When one of your rules wants you asked, the agent is told to ask you and to wait for your answer.

## Install

At the prompt of a session, then answer `y` to add the marketplace and pick a scope:

```
/plugin install 4oban --marketplace gdanov/claude-4oban
```

In the desktop app: + next to the prompt box, Plugins, Add marketplace with `gdanov/claude-4oban`, then Add plugin. To try it in one session without installing it, clone the repository and start `claude --plugin-dir <path to the clone>`.

Update, pause or resume it in a shell. Sessions that are already running follow after `/reload-plugins`:

```sh
claude plugin update 4oban@4oban-marketplace
claude plugin disable 4oban@4oban-marketplace
claude plugin enable 4oban@4oban-marketplace
```

Remove it:

```sh
claude plugin uninstall 4oban@4oban-marketplace
claude plugin marketplace remove 4oban-marketplace
rm -r ~/.claude/4oban    # its logs and lists of rules
```

## How it works

**Beside your messages.** Claude Haiku reads how each message sounds and what it asks for. After a plain go ("yes", "ok, do it", "do 1 and 2") only the question about your rules comes, and in plan mode none. An annoyed or a confused message brings a note as well, in plan mode too: start with the fix and no apology, or explain in at most four plain sentences. In doubt it is read as annoyed. A slash command is not read and brings all three questions. Your text is not changed.

**At the first change.** A change is a file edit, the start of an agent or a workflow, and a Bash command such as `git commit`, `git push`, `sed -i`, `cp`, `rm`, a package install or output that goes into a file. Agents that only read, and files in the session's own folders or in temp folders, do not count. Nothing is checked in plan mode. The agent reads the rule in the words of its file, the reason and what had to come first. When that is to ask you, it is told to ask now and to wait. Subagents started later get the rules that apply, at the end of their prompt.

**Before you see the message.** A message is held when the turn used a tool or the message has a flagged sentence. Claude Haiku looks for these sentences and names one when in doubt, so the agent is also asked about some that are fine, six at most. The rules are checked when the turn changed a file or ran a command that does more than read. After a repair they are checked once more, and what is still broken stands in a line above the message: the rule and the action that broke it. The agent can object to a finding, but one whose repair is to ask you is settled only by asking you. If the turn ends without a new message, for example after Esc, you see the held one.

**Question dialogs.** The first one in a turn is returned to the agent once: what the conversation, your rules or the code settle, it decides itself; what only you can know, it asks again. Dialogs go to you at once in plan mode, and when a check found that a rule speaks against the change or wants you asked.

**Heavy commands.** After a Bash command that starts a whole test suite, a build of all packages or a load test, the agent reads that others may share the CPU: next time only what its change touches, with few workers, one at a time.

**When a step is over.** That is a commit, a push or a pull request, a run of all tests that passed or goes on in the background, or the last task of the agent's list, if something was changed since the last one. Beside the result the agent reads what speaks for compacting now, if anything does:

- The room left before Claude Code compacts by itself is smaller than what the last step took.
- The session has already made as many requests to the model as it takes for a compaction to pay for itself. The agent gets that number and judges whether as many are still to come.
- The last two checked turns broke rules, and most of the turns before them, since the last compaction, did not.

It hears nothing in plan mode, after a test run that failed, while other agents work, and while a broken rule or a question to you is open. The next step that ends then counts for both.

The agent decides. With the tool `compact` it says what the summary has to hold and what it does next. Once its turn is over the conversation is compacted, and the agent goes on with that step by itself. The closing message of the turn in between is not held; what was done in it is checked with the next one. Without a next step the session waits for you. A message of yours, or Esc, cancels what it had planned.

**On screen.** The status line says when a check runs. The plugin's own steps are hidden until you expand the transcript. When a model call fails or takes too long (6 seconds for your message, 10 for the search of a closing message, 20 for a check of the rules), the message or the change goes through without it, and one line per session says which part failed and why.

## Known limits

- **The checks miss broken rules, and find some that are not broken.** How often has not been measured.
- It comes after the fact. A push, a sent message or a deleted file is not taken back.
- Later changes in the same turn, and changes made by a script, a background command or an MCP tool, are looked at only at its end.
- The plugin does not look at the repository. It knows the branch only when a command or a message names it.
- The check after a turn sees one line per call, not what a file says after an edit, and not the calls of a subagent.
- The prices that tell when a compaction pays are written into the plugin. For a model it does not know, and before the first compaction it has seen, that reason is left out.
- Only prompts typed in the terminal or sent over Remote Control count as yours. Prompts from `claude -p` or the Agent SDK bring no questions, and no check at the first change. Closing messages are held there too, and nothing is said about compacting.

## Development

`bun run gate` runs `claude plugin validate`, `claude plugin test` and `tsc`. The API types `tsc` reads (`.claude-plugin/types/`) are written by Claude Code the first time it loads the plugin from this folder (`claude --plugin-dir .`), and stay out of git.

## License

[MIT](LICENSE)
