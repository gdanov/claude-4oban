import { describe, expect, test } from 'claude-code/testing'

import { aheadOf, briefOf } from '../hooks/brief'
import { KINDS } from '../hooks/detect'
import { judging } from '../hooks/judge'
import { overloadReason } from '../hooks/load'
import { GAP_KINDS } from '../hooks/proof'
import { BEFORE_PROMPT, CHECK_PROMPT } from '../hooks/prompts'
import * as texts from '../hooks/texts'

/**
 * Words that rule files often hold. The plugin points to the files and
 * repeats none of them. Of the prompts in prompts.ts, LIST_PROMPT is not in
 * this test: it names the parts of git's output that the checks read.
 */
const RULE_WORDS = ['main', 'master', 'branch', 'worktree', 'origin', 'commit', 'push', 'merge', 'rebase', 'stash', 'reset', 'restore', 'deploy', 'release', 'production', 'staging', 'npm', 'Docker', 'TypeScript', 'Python', 'lint', 'indent', 'emoji']

const found = KINDS.map(kind => ({ quote: 'x', kinds: [kind] }))
const FULL = { how: 'refused', needs: { order: true, change: true }, isAsking: false } as const
const HURDLE = { rule: 'q', path: '/r/a.md', why: 'w', first: 'f' }
const BREACH = { rule: 'q', path: '/r/a.md', did: 'Edit: a.ts', why: 'w', repair: 'r' }
const TO_ASK = { ...BREACH, repair: 'Ask the user.' }
const LOOK = { found: [], actions: [], breaches: [], isAgain: false }
const GAPS = GAP_KINDS.map(kind => ({ kind, quote: 'q' }))
const rows = [{ by: 'user' as const, text: 'go' }, { by: 'dialog' as const, question: 'Where?', options: [], text: 'Here' }]
const judge = (plan: string) => {
  const { system, prompt } = judging({ rows, isCut: true, order: 'go', plan })
  return `${system}\n${prompt}`
}
const said = {
  ...texts.MOOD_CONTEXT,
  start: texts.startText(FULL),
  'start after a question': texts.startText({ ...FULL, isAsking: true }),
  'start without files': texts.startText({ ...FULL, needs: { order: true, change: false } }),
  'start after a go': texts.startText({ ...FULL, needs: { order: false, change: true } }),
  'start after a script': texts.startText({ ...FULL, how: 'script' }),
  'short refusal': texts.STILL_CLOSED,
  'short word after a script': texts.SCRIPT_AGAIN,
  accepted: texts.ACCEPTED,
  'not accepted': texts.gapsText(GAPS, []),
  'a rule in the way': texts.gapsText([], [HURDLE]),
  'a rule in the way beside other gaps': texts.gapsText(GAPS, [HURDLE]),
  'for a subagent': texts.agentText([HURDLE]),
  'asked by a subagent': texts.NOT_FOR_AGENTS,
  'tool for changes': JSON.stringify(texts.GATE_SPEC),
  nudge: texts.nudgeText({ ...LOOK, found, actions: ['changed /a.ts'] }),
  'nudge with rules': texts.nudgeText({ ...LOOK, found, breaches: [BREACH] }),
  'nudge with a question': texts.nudgeText({ ...LOOK, breaches: [TO_ASK, BREACH] }),
  'second nudge': texts.nudgeText({ ...LOOK, breaches: [BREACH], isAgain: true }),
  'bare nudge': texts.nudgeText(LOOK),
  'what the second check reads': briefOf({ rows, from: 0, isStarted: true, notes: [{ path: 'n', content: 'n' }], known: ['k'], acts: ['a'], draft: 'd', state: ['s'], earlier: [BREACH], disputes: [{ rule: 'q', reason: 'r' }] }).text,
  'what the check before a change reads': aheadOf({ rows, from: 0, isStarted: true, notes: [{ path: 'n', content: 'n' }], known: ['k'], acts: [], state: ['s'], call: 'c', words: 'w' }),
  'the check of a turn': CHECK_PROMPT,
  'the check before a change': BEFORE_PROMPT,
  question: texts.QUESTION_RETURNED,
  'not judged true': texts.gapsText(GAPS.filter(({ kind }) => kind.startsWith('refused')), []),
  'judge of a small change': judge('small: x'),
  'judge of typed words': judge('go'),
  'judge of a dialog': judge('Here'),
  'a part is off': Object.values(texts.OFF).join(' '),
  tool: [JSON.stringify(texts.CHECK_SPEC), texts.NOT_SHOWN, texts.NOTHING_FOUND, texts.NOTED, texts.ONLY_ASKING].join(' '),
  rows: [texts.WORKING, texts.CHECKING, texts.LOOKING_AHEAD, texts.HELD_TITLE, texts.brokenLine(BREACH)].join(' '),
  load: overloadReason('90 80 70\n8\n') ?? '',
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
  for (const name of ['start', 'start after a question', 'start without files', 'start after a go', 'start after a script', 'accepted', 'a rule in the way', 'nudge', 'nudge with rules', 'nudge with a question', 'second nudge', 'bare nudge', 'question'] as const) {
    test(name, () => expect(said[name]).toContain('still needs their go'))
  }
})

describe('the texts stay short', () => {
  const count = (text: string) => (text.match(/[\p{L}\d][\p{L}\d'’`-]*/gu) ?? []).length

  test('start', () => expect(count(said.start)).toBeLessThanOrEqual(150))
  test('short refusal', () => expect(count(texts.STILL_CLOSED)).toBeLessThanOrEqual(30))
  test('a rule in the way', () => expect(count(texts.gapsText([], [HURDLE]))).toBeLessThanOrEqual(110))
  test('nudge with one habit', () => expect(count(texts.nudgeText({ ...LOOK, found: found.slice(0, 1) }))).toBeLessThanOrEqual(160))
})
