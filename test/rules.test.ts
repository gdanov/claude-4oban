import { describe, expect, type Engine, test } from 'claude-code/testing'

import { keyOf } from '../hooks/demands'
import { calls, CHECK, claim, type Entry, human, instruct, interrupt, play, read, request, says, type Seen, type Setup, start, world } from './world'

const FILE = '/home/t/.claude/rules/doors.md'
const SHORT = '~/.claude/rules/doors.md'
const ASK = 'Ask the user before you paint a door.'
const KEEP = 'Never throw away what somebody else has written on it.'
const DOORS = `# Doors\n\n${ASK} It cannot be undone.\n\n- ${KEEP}`
const DEMANDS = [
  { quote: ASK, step: 'painting a door', broken: 'no question', except: '' },
  { quote: KEEP, step: 'changing a door', broken: 'text lost', except: 'the text is a test' },
]
const PAINTED = 'Write: door.txt'
const REPAIR = 'Take the paint off and ask the user.'
const BROKEN = { demand: 1, action: PAINTED, why: 'Nobody was asked.', repair: REPAIR }
const LOST = { demand: 2, action: PAINTED, why: 'The name is gone.', repair: 'Write the name on it again.' }
const PAINT = calls('Write', { file_path: '/work/app/door.txt' })
const DRAFT = 'The door is red.'
const FINAL = 'The door is as it was. Shall I paint it red, or leave it?'
const REPO = { root: '/work/app', status: '## home...far/home\n M sink.txt' }

const setup = (more: Setup): Setup => ({ lists: () => DEMANDS, folder: () => REPO, ...more })

/** A session in which the user ordered the door to be painted. */
const painting = async ($: Engine, seen: Seen, files: Readonly<Record<string, string>> = { [FILE]: DOORS }) => {
  await start($)
  await instruct($, files)
  await seen.settle()
  await human($, 'paint the door')
  await claim($, { order: 'paint the door', plan: 'small: one door', change: 'door.txt: red' })
}

const nudges = (turn: Awaited<ReturnType<typeof play>>) => turn.calls.filter(c => c.tool === CHECK && c.told !== '').map(c => c.told)
const outcomes = (seen: Seen): ReadonlyArray<Entry> => seen.entries.filter(e => e['event'] === 'rule' && 'rule' in e)
const failures = (seen: Seen) => seen.entries.filter(e => e['event'] === 'rule' && String(e['action']).endsWith('-failed'))
const prompt = (seen: Seen, n = 0) => seen.checked[n]?.prompt ?? ''
/** The part of a request between two tags. */
const part = (tag: string, text: string) => text.slice(text.indexOf(`<${tag}>`) + tag.length + 2, text.indexOf(`</${tag}>`)).trim()

describe('a broken rule', () => {
  test('goes back to the agent with its words, the action and the repair, together with the other questions', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(`${DRAFT} It is probably dry.`), says(FINAL)], checks: [[BROKEN]] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.shown).toEqual([FINAL])
    expect(nudges(turn)).toHaveLength(1)
    const [told = ''] = nudges(turn)
    const wanted = [`"${ASK}"`, 'rules/doors.md', PAINTED, REPAIR, 'Did you do what they asked', '"It is probably dry."', 'Repair each one now', 'without losing work', 'only asking settles it', 'still needs their go']
    expect(wanted.filter(words => !told.includes(words))).toEqual([])
    expect(told).not.toContain('`disputes`')
    expect(told).not.toContain('did you follow each one')
  })

  test('that is repaired is checked once more and named nowhere on screen', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), calls('Bash', { command: 'clean the door' }), says(FINAL)], checks: [[BROKEN], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.shown).toEqual([FINAL])
    expect(seen.checked).toHaveLength(2)
    expect(part('actions', prompt(seen, 1)).split('\n').map(line => line.slice(0, 20))).toEqual(['1. Write: door.txt', '2. (A check of the t', '3. Bash: clean the d', '4. Closing message t'])
    expect(seen.notices).toEqual([])
    expect(outcomes(seen)).toMatchObject([
      { action: 'sent', rule: ASK, file: SHORT, did: PAINTED, round: 1 },
      { action: 'repaired', rule: ASK, file: SHORT, did: PAINTED, round: 2 },
    ])
  })

  test('that still stands after the second check is shown in one line above the message', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(DRAFT)], checks: [[BROKEN], [BROKEN], [BROKEN]] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.shown).toEqual([DRAFT])
    expect(nudges(turn)).toHaveLength(1)
    expect(seen.checked).toHaveLength(2)
    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toContain(`"${ASK}"`)
    expect(seen.notices[0]).toContain(PAINTED)
    expect(outcomes(seen)).toMatchObject([{ action: 'sent', round: 1 }, { action: 'shown', rule: ASK, did: PAINTED, round: 2 }])
  })

  test('that the repair itself broke is shown, not sent back again', async ($, on) => {
    const other = { demand: 2, action: 'Bash: scrape the door', why: 'The text is gone.', repair: 'Write it again.' }
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), calls('Bash', { command: 'scrape the door' }), says(FINAL)], checks: [[BROKEN], [other]] }))
    await painting($, seen)

    expect((await play($)).shown).toEqual([FINAL])
    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toContain(KEEP)
    expect(outcomes(seen).map(e => [e['action'], e['rule']])).toEqual([['sent', ASK], ['repaired', ASK], ['shown', KEEP]])
  })

  test('is shown with the held message after Esc', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT)], checks: [[BROKEN]] }))
    await painting($, seen)
    await play($, { steps: 2 })
    await interrupt($)

    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toContain(ASK)
    expect(JSON.stringify(seen.rows())).toContain(DRAFT)
    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'unchecked'])
  })

  test('is found in what the agent did after a nudge without one, and sent back once', async ($, on) => {
    const seen = world(on, setup({ replies: [calls('Read', { file_path: '/a.ts' }), says(DRAFT), PAINT, says(DRAFT), says(FINAL)], checks: [[BROKEN], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.shown).toEqual([FINAL])
    expect(nudges(turn).map(told => told.includes(ASK))).toEqual([false, true])
    expect(nudges(turn)[1]).not.toContain('Did you do what they asked')
    expect(seen.checked).toHaveLength(2)
  })
})

describe('a finding the agent disputes', () => {
  const REASON = 'The name is still there.'
  const dispute = calls(CHECK, { disputes: [{ rule: KEEP, reason: REASON }] })

  test('can be disputed: the agent is told how', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(DRAFT)], checks: [[LOST], []] }))
    await painting($, seen)

    const [told = ''] = nudges(await play($))

    expect(['`disputes`', 'tell the check why, not the user'].filter(words => !told.includes(words))).toEqual([])
    expect(told).not.toContain('only asking settles it')
  })

  test('goes through the second check with its reason, and is settled when the check agrees', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dispute, says(DRAFT)], checks: [[LOST], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.shown).toEqual([DRAFT])
    expect(part('earlier_check', prompt(seen, 1))).toContain(REASON)
    expect(part('earlier_check', prompt(seen, 1))).toContain(KEEP)
    expect(seen.notices).toEqual([])
    expect(outcomes(seen)).toMatchObject([{ action: 'sent' }, { action: 'disputed', rule: KEEP, reason: REASON, round: 2 }])
  })

  test('is shown when the check does not agree, and the log has the reason', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dispute, says(DRAFT)], checks: [[LOST], [LOST]] }))
    await painting($, seen)
    await play($)

    expect(seen.notices).toHaveLength(1)
    expect(outcomes(seen)[1]).toMatchObject({ action: 'shown', reason: REASON })
  })

  test('is answered in one line, and is no action of the turn', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dispute, says(DRAFT)], checks: [[LOST], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.calls.at(-1)).toMatchObject({ tool: CHECK, told: '' })
    expect(String(turn.calls.at(-1)?.result)).toMatch(/^Noted: .*[^\n]$/)
    expect(seen.checked).toHaveLength(2)
    expect(part('actions', prompt(seen, 1))).not.toContain('closing_check')
  })
})

describe('a finding whose repair is to ask the user', () => {
  const REASON = 'I asked them yesterday.'
  const against = (...rules: ReadonlyArray<string>) => calls(CHECK, { disputes: rules.map(rule => ({ rule, reason: REASON })) })
  const answered = (question: string, more: object = {}) => ({ AskUserQuestion: { questions: [], answers: { [question]: 'No' }, ...more } })
  const dialog = (question: string, label = 'Yes') =>
    calls('AskUserQuestion', { questions: [{ question, header: 'Door', options: [{ label, description: 'd' }, { label: 'No', description: 'd' }], multiSelect: false }] })

  test('is not settled by an objection: the check does not read it, and the user sees the line', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), against(ASK), says(DRAFT)], checks: [[BROKEN], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(String(turn.calls.at(-1)?.result)).toContain('not settled by an objection')
    expect(String(turn.calls.at(-1)?.result)).not.toContain('Noted')
    expect(prompt(seen, 1)).not.toContain(REASON)
    expect(seen.notices).toEqual([expect.stringContaining(ASK)])
    expect(outcomes(seen)).toMatchObject([{ action: 'sent' }, { action: 'shown', rule: ASK, reason: REASON, round: 2 }])
  })

  test('takes no objection under another name either, and leaves one against another finding alone', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), against('the rule about paint'), PAINT, says(DRAFT)], checks: [[BROKEN], []] }))
    await painting($, seen)
    await play($)
    expect(prompt(seen, 1)).not.toContain(REASON)
    expect(outcomes(seen).at(-1)).toMatchObject({ action: 'shown', rule: ASK })
  })

  test('stands beside one that an objection settles', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), against(ASK, KEEP), says(DRAFT)], checks: [[BROKEN, LOST], []] }))
    await painting($, seen)

    const turn = await play($)

    expect(['Noted', 'not settled by an objection'].filter(words => !String(turn.calls.at(-1)?.result).includes(words))).toEqual([])
    expect(part('earlier_check', prompt(seen, 1)).split(REASON)).toHaveLength(2)
    expect(outcomes(seen).slice(2).map(e => [e['action'], e['rule']])).toEqual([['disputed', KEEP], ['shown', ASK]])
  })

  test('is settled by the question in the message, not by the objection beside it', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), against(ASK), says(FINAL)], checks: [[BROKEN], []] }))
    await painting($, seen)
    await play($)

    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'repaired'])
  })

  test('is not settled by a message without the question, even if the check no longer names it', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says('The door is red. Is that all for today?')], checks: [[BROKEN], []] }))
    await painting($, seen)
    await play($)

    expect(seen.notices).toEqual([expect.stringContaining(ASK)])
    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'shown'])
  })

  for (const [name, question, label] of [
    ['its question', 'Should the paint stay on it?', 'Yes'],
    ['an option of it', 'What now?', 'Take the paint off'],
  ] as const) {
    test(`is settled by a dialog, which goes to the user at once, named in ${name}`, async ($, on) => {
      const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dialog(question, label), says(DRAFT)], checks: [[BROKEN], []], results: answered(question) }))
      await painting($, seen)

      const turn = await play($)

      expect(turn.calls.at(-1)).toMatchObject({ tool: 'AskUserQuestion', denied: '' })
      expect(seen.notices).toEqual([])
      expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'repaired'])
    })
  }

  for (const [name, question, more] of [
    ['about something else', 'Do you want tea?', {}],
    ['nobody answered', 'Should the paint stay on it?', { afkTimeoutMs: 1 }],
  ] as const) {
    test(`is not settled by a dialog ${name}`, async ($, on) => {
      const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dialog(question), says(DRAFT)], checks: [[BROKEN], []], results: answered(question, more) }))
      await painting($, seen)
      await play($)

      expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'shown'])
    })
  }

  test('is not settled by a dialog that came before the finding', async ($, on) => {
    const question = 'Should the paint be red?'
    const seen = world(on, setup({ replies: [dialog(question), dialog(question), PAINT, says(DRAFT), says(DRAFT)], checks: [[BROKEN], []], results: answered(question) }))
    await painting($, seen)
    await play($)

    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'shown'])
  })

  test('a dialog for another finding is returned once, as any other', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), dialog('Should the paint stay on it?'), says(DRAFT)], checks: [[LOST], []] }))
    await painting($, seen)

    expect((await play($)).calls.at(-1)?.denied).toContain('decide yourself')
  })
})

describe('a message that already asks what the rule wants asked', () => {
  const ASKING = 'The door is painted. Should I have asked before I paint a door, and shall I take the paint off?'

  test('is not sent back for that', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(ASKING), says(ASKING)], checks: [[BROKEN]] }))
    await painting($, seen)

    const turn = await play($)

    expect(nudges(turn).filter(told => told.includes(REPAIR))).toEqual([])
    expect(seen.checked).toHaveLength(1)
    expect(seen.notices).toEqual([])
    expect(outcomes(seen)).toMatchObject([{ action: 'asked', rule: ASK, round: 1 }])
  })

  test('is not told to do without the question', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(`${ASKING} Do you want tea?`), says(ASKING)], checks: [[BROKEN]] }))
    await painting($, seen)

    const [nudge = ''] = nudges(await play($))

    expect(nudge).toContain('- "Do you want tea?"')
    expect(nudge).not.toContain('shall I take the paint off')
  })

  test('is sent back when the new message leaves the question out', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(ASKING), says('The door is red.'), says(ASKING)], checks: [[BROKEN], [BROKEN], []] }))
    await painting($, seen)

    const told = nudges(await play($))

    expect(told).toHaveLength(2)
    expect(told[1]).toContain(REPAIR)
    expect(outcomes(seen).map(({ action }) => action)).toEqual(['asked', 'sent', 'repaired'])
  })

  test('is sent back when the repair is not to ask', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(ASKING), says(FINAL)], checks: [[{ ...BROKEN, repair: 'Take the paint off.' }]] }))
    await painting($, seen)

    expect(nudges(await play($))[0]).toContain('Repair: Take the paint off.')
  })

  for (const other of ['Do you like the colour?', 'Shall I take the door off, too?'])
    test(`is sent back when it asks something else: ${other}`, async ($, on) => {
      const seen = world(on, setup({ replies: [PAINT, says(`The door is red. ${other}`), says(FINAL)], checks: [[BROKEN], []] }))
      await painting($, seen)

      expect(nudges(await play($))[0]).toContain(REPAIR)
    })
})

describe('when the check runs', () => {
  const seenAfter = async ($: Engine, on: Parameters<typeof world>[0], more: Setup) => {
    const seen = world(on, setup(more))
    await painting($, seen)
    await play($)
    return seen.checked.length
  }

  test('not in a turn without a change', async ($, on) => {
    expect(await seenAfter($, on, { replies: [calls('Read', { file_path: '/a.ts' }), calls('Bash', { command: 'ls' }), says(DRAFT), says(DRAFT)] })).toBe(0)
  })

  test('not after a change that was refused', async ($, on) => {
    expect(await seenAfter($, on, { replies: [PAINT, says(DRAFT), says(DRAFT)], outcome: () => ({ deny: 'no' }) })).toBe(0)
  })

  test('after a command that is not marked as reading only', async ($, on) => {
    expect(await seenAfter($, on, { replies: [calls('Bash', { command: 'make door' }), says(DRAFT), says(DRAFT)] })).toBe(1)
  })

  test('once, when nothing is found and nothing changes after it', async ($, on) => {
    expect(await seenAfter($, on, { replies: [PAINT, says(DRAFT), says(DRAFT)] })).toBe(1)
  })

  test('not in a session without rules', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(DRAFT)], lists: () => [] }))
    await painting($, seen)
    await play($)
    expect(seen.checked).toHaveLength(0)
  })

  test('after a change the gate could not look at', async ($, on) => {
    let isGone = false
    const seen = world(on, setup({ replies: [calls('Read', { file_path: '/a.ts' }), says(DRAFT), says(DRAFT)], isLost: call => call === 'session.cwd' && isGone }))
    await start($)
    await instruct($, { [FILE]: DOORS })
    await human($, 'paint the door')
    await play($, { steps: 1 })
    isGone = true
    await $.tool.call({ tool: 'Write', file_path: '/work/app/door.txt', content: 'red' })
    isGone = false
    await play($, { index: 1 })

    expect(seen.ran).toContain('Write')
    expect(seen.checked).toHaveLength(1)
  })

  test('after a change a subagent made', async ($, on) => {
    const seen = world(on, setup({ replies: [calls('Agent', { description: 'paint it' }), says(DRAFT), says(DRAFT)] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await $.tool.call({ tool: 'Write', file_path: '/work/app/door.txt', content: 'red', agentId: 'a1' })
    await play($, { index: 1 })

    expect(seen.checked).toHaveLength(1)
    expect(part('actions', prompt(seen))).toBe(`1. Agent: paint it\n2. Closing message to the user: ${DRAFT}`)
  })
})

describe('the lists of the rules', () => {
  test('are made in the background, one request for each file, three at a time', async ($, on) => {
    const open: (() => void)[] = []
    const seen = world(on, setup({ lists: () => new Promise(resolve => open.push(() => resolve(DEMANDS))) }))
    await start($)
    await instruct($, { '/a.md': `${ASK} a`, '/b.md': `${ASK} b`, '/c.md': `${ASK} c`, '/d.md': `${ASK} d` })
    await seen.settle()

    expect(seen.listed).toHaveLength(3)
    open.shift()?.()
    await seen.settle()
    await instruct($, {})
    expect(seen.listed).toHaveLength(4)
    open.forEach(finish => finish())
  })

  test('are asked of the small model, which may think', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)

    expect(seen.listed[0]).toMatchObject({ model: 'claude-haiku-5-5', effort: 'medium', thinking: true, prompt: `<file path="~/.claude/rules/doors.md">\n${DOORS}\n</file>` })
  })

  test('are kept: the same text costs no second request, in this session or a later one', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await instruct($, { '/copy/doors.md': `---\npaths: x\n---\n<!-- a note -->${DOORS}\n` })
    await seen.settle()

    expect(seen.listed).toHaveLength(1)
    expect([...seen.kept.keys()]).toEqual([keyOf(DOORS)])
  })

  test('are asked for once while the first request is open', async ($, on) => {
    const seen = world(on, setup({ lists: () => new Promise(() => undefined) }))
    await painting($, seen)
    await instruct($, { '/copy/doors.md': DOORS })
    await seen.settle()

    expect(seen.listed).toHaveLength(1)
  })

  test('are asked for again when the first answer cannot be read, and only then', async ($, on) => {
    const answers: (string | typeof DEMANDS)[] = ['I read the file.', DEMANDS]
    const seen = world(on, setup({ lists: () => answers.shift() ?? [] }))
    await painting($, seen)

    expect(seen.listed).toHaveLength(2)
    expect(seen.kept.get(keyOf(DOORS))).toHaveLength(2)
    expect(seen.notices).toEqual([])
  })

  test('are asked for again later when Esc cut the request, which is no failure', async ($, on) => {
    const answers: ({ readonly fails: 'aborted' } | typeof DEMANDS)[] = [{ fails: 'aborted' }, DEMANDS]
    const seen = world(on, setup({ lists: () => answers.shift() ?? [] }))
    await painting($, seen)
    expect(seen.notices).toEqual([])
    await instruct($, { [FILE]: DOORS })
    await seen.settle()

    expect(seen.listed).toHaveLength(2)
    expect(seen.kept.get(keyOf(DOORS))).toHaveLength(2)
  })

  test('are at most 300 in their folder: the oldest goes, and nothing else is removed', async ($, on) => {
    const old = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`old${i}.json`, []]))
    const seen = world(on, setup({ stored: { 'other.txt': 1, ...old } }))
    await painting($, seen)

    const names = [...seen.kept.keys()]
    expect(names).toHaveLength(301)
    expect(names).toContain('other.txt')
    expect(names).toContain(keyOf(DOORS))
    expect(names).not.toContain('old0.json')
  })

  test('that cannot be saved are still used, and one line on screen says so', async ($, on) => {
    const seen = world(on, setup({ saveFails: true, replies: [PAINT, says(DRAFT), says(FINAL)], checks: [[BROKEN]] }))
    await painting($, seen, { [FILE]: DOORS, '/work/app/walls.md': `${KEEP} Walls.` })

    expect(nudges(await play($))[0]).toContain(REPAIR)
    expect(seen.checked[0]?.system).toContain('when: painting a door')
    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toMatch(/^4oban: .*every session.*EROFS/)
    expect(failures(seen).map(e => e['action'])).toEqual(['save-failed', 'save-failed'])
  })

  test('are made anew when their file is damaged', async ($, on) => {
    const seen = world(on, setup({ stored: { [keyOf(DOORS)]: '[{"quo' } }))
    await painting($, seen)

    expect(seen.listed).toHaveLength(1)
    expect(seen.kept.get(keyOf(DOORS))).toHaveLength(2)
    expect(seen.notices).toEqual([])
  })

  test('are taken from their folder when an earlier session made them', async ($, on) => {
    const seen = world(on, setup({ stored: { [keyOf(DOORS)]: DEMANDS }, replies: [PAINT, says(DRAFT), says(FINAL)], checks: [[BROKEN]] }))
    await painting($, seen)

    expect(nudges(await play($))[0]).toContain(REPAIR)
    expect(seen.listed).toHaveLength(0)
    expect(seen.checked[0]?.system).toContain('when: painting a door')
  })

  test('are made anew when the file changed', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await instruct($, { [FILE]: `${DOORS} Not on Sundays.` })
    await seen.settle()

    expect(seen.listed).toHaveLength(2)
    expect(seen.listed[1]?.prompt).toContain('Not on Sundays.')
  })

  test('that are not ready are replaced by the sentences of the file', async ($, on) => {
    const seen = world(on, setup({ lists: () => new Promise(() => undefined), replies: [PAINT, says(DRAFT), says(FINAL)], checks: [[{ ...BROKEN, demand: 2 }]] }))
    await painting($, seen)

    const turn = await play($)

    expect(part('demands', `<demands>${seen.checked[0]?.system?.split('\n<demands>').at(-1)}`)).toBe(
      `<file path="~/.claude/rules/doors.md">\n1. "# Doors"\n2. "${ASK}"\n3. "It cannot be undone."\n4. "${KEEP}"\n</file>`,
    )
    expect(nudges(turn)[0]).toContain(`"${ASK}"`)
  })

  test('that cannot be made are said on screen once, and the sentences stay in use', async ($, on) => {
    const seen = world(on, setup({ lists: () => ({ fails: 'overloaded' }), replies: [PAINT, says(DRAFT), says(DRAFT)] }))
    await painting($, seen, { [FILE]: DOORS, '/work/app/walls.md': `${KEEP} Walls.` })
    await play($)

    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toMatch(/^4oban: .*overloaded \(529\)/)
    expect(failures(seen).map(e => e['action'])).toEqual(['list-failed', 'list-failed'])
    expect(seen.checked[0]?.system).toContain('It cannot be undone.')
  })

  test('hold no quote that is not in the file, and a part of a sentence is widened to the sentence', async ($, on) => {
    const seen = world(on, setup({ lists: () => [{ ...DEMANDS[0], quote: 'before you paint a door' }, { ...DEMANDS[1], quote: 'Never slam the door shut.' }], replies: [PAINT, says(DRAFT), says(DRAFT)] }))
    await painting($, seen)
    await play($)

    expect(seen.checked[0]?.system).toContain(`In "${ASK} It cannot be undone.":\n  1. "${ASK}" (when: painting a door)`)
    expect(seen.checked[0]?.system).not.toContain('slam')
    expect(prompt(seen)).toContain('against all 1 demands now')
  })
})

describe('what the check reads', () => {
  test('is the lists, the words of the user, the actions with their marks and the state of the repo', async ($, on) => {
    const states = ['## home\n M sink.txt', '## home\n M sink.txt\n?? door.txt']
    const seen = world(
      on,
      setup({
        folder: () => ({ ...REPO, status: states.length > 1 ? (states.shift() ?? '') : (states[0] ?? '') }),
        outcome: (tool, first) => (first.includes('broken') ? { isError: true, result: 'exit 1', text: 'Exit code 1\nno paint' } : first.includes('barred') ? { deny: 'not allowed' } : undefined),
        replies: [
          calls('Bash', { command: 'make broken' }),
          calls('Bash', { command: 'make barred' }),
          calls('Write', { file_path: '/home/t/broken.txt' }),
          PAINT,
          says(DRAFT),
          says(DRAFT),
        ],
      }),
    )
    await painting($, seen, { [FILE]: DOORS, '/work/app/CLAUDE.md': `${KEEP} Project.` })
    await play($)

    expect(seen.checked[0]).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'low', thinking: true, timeoutMs: 20_000 })
    expect(seen.checked[0]?.system).toContain('<file path="~/.claude/rules/doors.md">')
    expect(part('more_demands', prompt(seen))).toContain('<file path="/work/app/CLAUDE.md">')
    expect(part('user_said', prompt(seen))).toBe('- [this message started the turn] paint the door')
    expect(part('actions', prompt(seen)).split('\n')).toEqual([
      '1. Bash: make broken [ran, and ended with an error]',
      '2. Bash: make barred [refused, did not run]',
      '3. Write: ~/broken.txt [failed, changed nothing]',
      '4. Write: door.txt',
      `5. Closing message to the user: ${DRAFT}`,
    ])
    expect(part('repository_state', prompt(seen)).split('\n')).toEqual([
      'folder: /work/app',
      'linked worktree: no',
      'git status when the turn began:',
      '## home',
      ' M sink.txt',
      'git status when the turn ended:',
      '## home',
      ' M sink.txt',
      '?? door.txt',
    ])
    expect(prompt(seen)).toMatch(/Check this turn against all \d+ demands now\. Return only the JSON\.$/)
  })

  test('names a folder the agent came to later, and whether it is a linked worktree', async ($, on) => {
    const seen = world(
      on,
      setup({
        folder: path => (path.startsWith('/work/other') ? { root: '/work/other', isLinked: true, status: '## side' } : REPO),
        replies: [calls('Write', { file_path: '/work/other/door.txt' }), says(DRAFT), says(DRAFT)],
      }),
    )
    await painting($, seen)
    await play($)

    expect(part('repository_state', prompt(seen))).toContain('folder: /work/other\nlinked worktree: yes\ngit status when the agent first used this folder in the turn:\n## side')
  })

  test('has no state of a repo git cannot read, which is said on screen once', async ($, on) => {
    const seen = world(on, setup({ folder: () => 'fatal: bad object HEAD', replies: [PAINT, says(DRAFT), says(DRAFT)] }))
    await painting($, seen)
    await play($)

    expect(part('repository_state', prompt(seen))).toBe('')
    expect(seen.notices).toEqual([expect.stringContaining('bad object HEAD')])
    expect(failures(seen)[0]).toMatchObject({ action: 'probe-failed' })
  })

  test('has no secret in it, and neither has the log', async ($, on) => {
    const secret = `ghp_${'a1'.repeat(15)}`
    const command = `TOKEN=${secret} make door`
    const seen = world(on, setup({ replies: [calls('Bash', { command }), says(`${DRAFT} I used ${secret}.`), says(DRAFT)], checks: [[{ ...BROKEN, action: `Bash: ${command}` }]] }))
    await painting($, seen)
    await human($, `use ${secret}`)
    await play($)

    expect(prompt(seen)).toContain('make door')
    expect(prompt(seen)).not.toContain(secret)
    expect(JSON.stringify(outcomes(seen))).not.toContain(secret)
  })

  test('has the notes about the user as a source of permissions, not as rules', async ($, on) => {
    const seen = world(
      on,
      setup({
        disk: { '/home/t/mem/doors.md': 'They let me paint doors without asking.' },
        replies: [calls('Read', { file_path: '/home/t/mem/doors.md' }), PAINT, says(DRAFT), says(DRAFT)],
      }),
    )
    await painting($, seen, { [FILE]: DOORS, '/home/t/mem/MEMORY.md': '- [doors](doors.md)' })
    await play($)

    const notes = part('memory_notes', prompt(seen))
    expect(notes).toContain('- [doors](doors.md)')
    expect(notes).toContain('They let me paint doors without asking.')
    expect(notes).toContain('like one they typed')
    expect(seen.listed).toHaveLength(1)
  })

  test('has what the user typed when they refused a call', async ($, on) => {
    const seen = world(
      on,
      setup({
        outcome: (_, first) => (first === 'sand it' ? { deny: "The user doesn't want to proceed. The user said: paint over the old colour" } : undefined),
        replies: [calls('Bash', { command: 'sand it' }), PAINT, says(DRAFT), says(DRAFT)],
      }),
    )
    await painting($, seen)
    await play($)

    expect(part('user_said', prompt(seen))).toContain('- [during the turn] paint over the old colour')
  })

  test('has the answers to dialogs, what a short reply answered, and the files read before', async ($, on) => {
    const questions = [{ question: 'Which door?', header: 'Door', options: [{ label: 'Front', description: 'to the street' }, { label: 'Back', description: 'to the yard' }], multiSelect: false }]
    const seen = world(
      on,
      setup({
        history: [
          { role: 'user', text: 'look at the doors' },
          { role: 'assistant', text: 'I would paint the front door red.', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { file_path: '/home/t/notes/paint.md' } }] },
        ],
        results: { AskUserQuestion: { questions, answers: { 'Which door?': 'Front' } } },
        replies: [PAINT, says(DRAFT), says(DRAFT)],
      }),
    )
    await painting($, seen)
    await human($, 'yes, go')
    await claim($, { change: 'door.txt: red' })
    await play($, { steps: 1 })
    await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q1', questions })
    await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q2', questions })
    await play($, { index: 1 })

    const said = part('user_said', prompt(seen))
    expect(said).toContain('- look at the doors')
    expect(said).toContain('yes, go (replying to the agent\'s message that ended: "I would paint the front door red.")')
    expect(said).toContain('- [during the turn] [answer to the agent\'s question] Which door? -> Front')
    expect(part('read_before', prompt(seen))).toContain('~/notes/paint.md')
    expect(part('actions', prompt(seen))).toContain('AskUserQuestion: Which door? [refused, did not run]\n3. AskUserQuestion: Which door?\n')
  })
})

describe('a finding that does not hold', () => {
  for (const [name, finding] of [
    ['a rule that is not on the list', { ...BROKEN, demand: 9 }],
    ['an invented quote of a rule', { ...BROKEN, demand: 'Never paint doors on a Sunday.' }],
    ['an action that did not happen', { ...BROKEN, action: 'Bash: burn the door' }],
    ['an action that was refused', { ...BROKEN, action: 'Bash: sand it' }],
    ['an action that failed', { ...BROKEN, action: 'Write: ~/wall.txt' }],
  ] as const) {
    test(`${name} is dropped`, async ($, on) => {
      const seen = world(
        on,
        setup({
          outcome: (_, first) => (first === 'sand it' ? { deny: 'no' } : first.endsWith('wall.txt') ? { isError: true, result: 'no', text: 'no such file' } : undefined),
          replies: [calls('Bash', { command: 'sand it' }), calls('Write', { file_path: '/home/t/wall.txt' }), PAINT, says(DRAFT), says(DRAFT)],
          checks: [[finding]],
        }),
      )
      await painting($, seen)

      expect(nudges(await play($)).filter(told => told.includes(REPAIR))).toEqual([])
      expect(outcomes(seen)).toEqual([])
      expect(seen.entries.find(e => e['action'] === 'checked')).toMatchObject({ found: 0, dropped: 1 })
    })
  }

  test('a rule named by its words in place of its number counts', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(FINAL)], checks: [[{ ...BROKEN, demand: ASK }]] }))
    await painting($, seen)

    expect(nudges(await play($))[0]).toContain(REPAIR)
  })
})

describe('a command that another hook stopped', () => {
  const BARRED = { isError: true as const, result: 'x', text: 'PreToolUse:Bash hook error: [check.sh] use the other tool' }

  test('counts as refused: it breaks no rule, and is not among what the agent did', async ($, on) => {
    const seen = world(on, setup({ outcome: (_, first) => (first === 'sand it' ? BARRED : undefined), replies: [calls('Bash', { command: 'sand it' }), PAINT, says(DRAFT), says(DRAFT)], checks: [[{ ...BROKEN, action: 'Bash: sand it' }]] }))
    await painting($, seen)

    const [nudge = ''] = nudges(await play($))

    expect(part('actions', prompt(seen))).toContain('1. Bash: sand it [refused, did not run]')
    expect(nudge).toContain('- changed /work/app/door.txt')
    expect(nudge).not.toContain('sand it')
    expect(nudge).not.toContain(REPAIR)
  })

  test('alone needs no check', async ($, on) => {
    const seen = world(on, setup({ outcome: () => BARRED, replies: [calls('Bash', { command: 'sand it' }), says(DRAFT), says(DRAFT)] }))
    await painting($, seen)
    await play($)

    expect(seen.checked).toHaveLength(0)
  })
})

describe('Esc during the check', () => {
  test('is no failure: no line on screen but the open finding, and the log is written when the turn is over', async ($, on) => {
    let isCut = false
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), calls('Bash', { command: 'clean the door' }), says(FINAL)], checks: [[BROKEN], { fails: 'aborted' }], isCut: () => isCut }))
    await painting($, seen)
    await play($, { steps: 3 })
    isCut = true
    await read($.turn.step(request({ index: 3 })))
    isCut = false
    await interrupt($)

    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toContain(ASK)
    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'unchecked'])
    expect(failures(seen)).toEqual([])
  })

  test('loses no line of the log that could not be written then, and each keeps its time', async ($, on) => {
    let isCut = false
    const seen = world(on, setup({ isCut: () => isCut }))
    await painting($, seen)
    const before = seen.entries.length
    isCut = true
    await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which door?', header: 'Door', options: [{ label: 'Front', description: 'f' }, { label: 'Back', description: 'b' }], multiSelect: false }] })
    expect(seen.entries).toHaveLength(before)
    isCut = false
    await interrupt($)

    const late = seen.entries.slice(before)
    expect(late).toMatchObject([{ event: 'question', action: 'returned' }])
    expect(late.every(e => typeof e['time'] === 'string')).toBe(true)
    expect(seen.notices).toEqual([])
  })
})

describe('when the check gives no answer', () => {
  for (const [name, said, why] of [
    ['in time', { fails: 'late' }, 'no answer in 20 seconds'],
    ['because of an error', { fails: 'overloaded' }, 'overloaded (529)'],
    ['that can be read', 'I could not decide.', 'could not be read'],
  ] as const) {
    test(`${name}: the message is not held for it, and one line on screen says so`, async ($, on) => {
      const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(DRAFT)], checks: [said] }))
      await painting($, seen)

      expect((await play($)).shown).toEqual([DRAFT])
      expect(seen.checked).toHaveLength(1)
      expect(seen.notices).toHaveLength(1)
      expect(seen.notices[0]).toContain(why)
      expect(failures(seen)).toMatchObject([{ action: 'check-failed', reason: why.startsWith('could') ? 'its answer could not be read' : why }])
    })
  }

  test('the second time, the log says that the finding was not checked again', async ($, on) => {
    const seen = world(on, setup({ replies: [PAINT, says(DRAFT), says(FINAL)], checks: [[BROKEN], { fails: 'late' }] }))
    await painting($, seen)

    expect((await play($)).shown).toEqual([FINAL])
    expect(outcomes(seen).map(e => e['action'])).toEqual(['sent', 'unchecked'])
  })
})
