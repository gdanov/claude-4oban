import { describe, expect, test } from 'claude-code/testing'

import { aheadOf, briefOf } from '../hooks/brief'
import { KINDS } from '../hooks/detect'
import { BEFORE_PROMPT, CHECK_PROMPT, FLAG_PROMPT, HEAR_PROMPT, LIST_PROMPT } from '../hooks/prompts'
import * as texts from '../hooks/texts'

/** Words that rule files often hold. The plugin points to the files and repeats none of them. */
const RULE_WORDS = ['main', 'master', 'worktree', 'git', 'origin', 'commit', 'push', 'merge', 'rebase', 'stash', 'reset', 'restore', 'deploy', 'release', 'production', 'staging', 'npm', 'Docker', 'TypeScript', 'Python', 'lint', 'indent', 'emoji']

const found = KINDS.map(kind => ({ quote: 'x', kinds: [kind] }))
const HURDLE = { rule: 'q', path: '/r/a.md', why: 'w', first: 'f', isToAsk: false }
const BREACH = { rule: 'q', path: '/r/a.md', did: 'Edit: a.ts', why: 'w', repair: 'r', isToAsk: false }
const TO_ASK = { ...BREACH, isToAsk: true }
const LOOK = { found: [], actions: [], breaches: [], isAgain: false }
const ADVICE = { size: 200_000, room: { left: 60_000, last: 90_000 }, breakEven: 31, isSlipping: true }
const rows = [{ by: 'user' as const, text: 'go' }, { by: 'dialog' as const, question: 'Where?', options: [], text: 'Here' }]
const said = {
  ...texts.MOOD_CONTEXT,
  start: texts.startText('work'),
  'start after a question': texts.startText('answer'),
  'start after a go': texts.startText('go'),
  'a rule against a change': texts.hurdlesText([HURDLE]),
  'a rule that wants a question': texts.hurdlesText([{ ...HURDLE, isToAsk: true }]),
  'for a subagent': texts.agentText([HURDLE]),
  nudge: texts.nudgeText({ ...LOOK, found, actions: ['changed /a.ts'] }),
  'nudge with rules': texts.nudgeText({ ...LOOK, found, breaches: [BREACH] }),
  'nudge with a question': texts.nudgeText({ ...LOOK, breaches: [TO_ASK, BREACH] }),
  'second nudge': texts.nudgeText({ ...LOOK, breaches: [BREACH], isAgain: true }),
  'bare nudge': texts.nudgeText(LOOK),
  'what the second check reads': briefOf({ rows, from: 0, isStarted: true, notes: [{ path: 'n', content: 'n' }], known: ['k'], acts: ['a'], draft: 'd', earlier: [BREACH], disputes: [{ rule: 'q', reason: 'r' }] }).text,
  'what the check before a change reads': aheadOf({ rows, from: 0, isStarted: true, notes: [{ path: 'n', content: 'n' }], known: ['k'], acts: [], call: 'c' }),
  'the check of a turn': CHECK_PROMPT,
  'the check of the first change': BEFORE_PROMPT,
  'the list of a file': LIST_PROMPT,
  'how a message sounds': HEAR_PROMPT,
  'the search of a closing message': FLAG_PROMPT,
  question: texts.QUESTION_RETURNED,
  'a part is off': Object.values(texts.OFF).join(' '),
  tool: [JSON.stringify(texts.CHECK_SPEC), texts.NOT_SHOWN, texts.NOTHING_FOUND, texts.NOTED, texts.ONLY_ASKING].join(' '),
  rows: [texts.HEARING, texts.READING, texts.WORKING, texts.CHECKING, texts.LOOKING_AHEAD, texts.HELD_TITLE, texts.brokenLine(BREACH)].join(' '),
  'heavy command': texts.HEAVY,
  'a step is over': texts.adviceText(ADVICE),
  'the next step after a compaction': texts.resumeText('n'),
  'compact tool': [JSON.stringify(texts.COMPACT_SPEC), texts.COMPACT_NOTED, texts.COMPACT_NOTED_LAST, texts.COMPACT_NOT_NOW, texts.COMPACT_NOT_YOURS, texts.keepText('k', 'n')].join(' '),
}

const names = (text: string, word: string) => new RegExp(`(?<![\\w])${word.replace('.', '\\.')}(?![\\w])`, 'i').test(text)

describe('no text names a rule of the user', () => {
  for (const [name, text] of Object.entries(said)) {
    test(name, () => {
      expect(text).not.toBe('')
      expect(RULE_WORDS.filter(word => names(text, word))).toEqual([])
    })
  }
})

describe('every nudge says that it permits nothing', () => {
  for (const name of ['start', 'start after a question', 'start after a go', 'a rule against a change', 'nudge', 'nudge with rules', 'nudge with a question', 'second nudge', 'bare nudge', 'question', 'a step is over', 'the next step after a compaction'] as const) {
    test(name, () => expect(said[name]).toContain('still needs their go'))
  }
})

describe('the texts stay short', () => {
  const count = (text: string) => (text.match(/[\p{L}\d][\p{L}\d'’`-]*/gu) ?? []).length

  test('start', () => expect(count(said.start)).toBeLessThanOrEqual(125))
  test('a rule against a change', () => expect(count(said['a rule against a change'])).toBeLessThanOrEqual(70))
  test('heavy command', () => expect(count(texts.HEAVY)).toBeLessThanOrEqual(40))
  test('a step is over, for one reason', () => expect(count(texts.adviceText({ size: 200_000, breakEven: 31, isSlipping: false }))).toBeLessThanOrEqual(125))
  test('nudge with one habit', () => expect(count(texts.nudgeText({ ...LOOK, found: found.slice(0, 1) }))).toBeLessThanOrEqual(160))
})
