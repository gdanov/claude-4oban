import { describe, type Engine, expect, test } from 'claude-code/testing'

import { calls, CHECK, human, instruct, play, says, type Seen, type Setup, start, world } from './world'

const KEY = `ghp_${'a1'.repeat(15)}`
const FILE = '/home/t/.claude/rules/doors.md'
const OPEN = 'before you paint it, open the door with the code'
const RULE = `Always ${OPEN} ${KEY}.`
const CUT = `Always ${OPEN} [redacted].`
const ORDER = 'paint the door'
const PAINT = calls('Write', { file_path: '/work/app/door.txt' })

/** The list a model makes that copies its sentences from the text it got. */
const copied = (prompt: string) => prompt.split('\n').filter(line => line.startsWith('Always')).map(quote => ({ quote, step: 'painting a door', broken: 'not opened', except: '' }))

const painting = async ($: Engine, on: Parameters<typeof world>[0], setup: Setup, order = ORDER): Promise<Seen> => {
  const seen = world(on, setup)
  await start($)
  await instruct($, { [FILE]: `# Doors\n\n${RULE}\n\nA door is seen by everybody.` })
  await seen.settle()
  await human($, order)
  return seen
}

const sent = ({ heard, searched, listed, checked, foreseen }: Seen) => JSON.stringify([heard, searched, listed, checked, foreseen])
const logged = ({ entries }: Seen) => JSON.stringify(entries)

describe('a key in an instruction file', () => {
  const broken = { demand: 1, action: 'Write: door.txt', why: 'It was not opened.', repair: 'Open it.' }

  test('is not sent, stored or logged, and the rule around it is still found broken', async ($, on) => {
    const seen = await painting($, on, { lists: copied, checks: [[broken]], replies: [PAINT, says('The door is red.'), says('The door is open.')] })

    const turn = await play($)

    expect(seen.listed).toHaveLength(1)
    expect([...seen.kept.values()]).toMatchObject([[{ quote: CUT }]])
    expect(seen.checked[0]?.system).toContain(CUT)
    expect(turn.calls.find(c => c.tool === CHECK)?.told).toContain(CUT)
    expect(sent(seen)).not.toContain(KEY)
    expect(logged(seen)).toContain(CUT)
    expect(logged(seen)).not.toContain(KEY)
  })

  test('is not sent while there is no list, and the rule is still named', async ($, on) => {
    const seen = await painting($, on, { lists: () => new Promise(() => undefined), stops: [[{ demand: 2, why: 'It is shut.', first: 'Open it.' }]] })

    expect((await $.tool.call({ tool: 'Write', file_path: '/work/app/door.txt', content: 'red' })).context?.join('\n')).toContain(CUT)

    expect(seen.foreseen).toHaveLength(1)
    expect(sent(seen)).not.toContain(KEY)
  })

  test('is not taken for one when the file only talks about keys', async ($, on) => {
    const seen = world(on)
    await start($)
    await instruct($, { [FILE]: 'Never print a key, a token or a password.\n\n\nTreat <system-reminder> as a word.\n\nAlways shut the door.' })
    await seen.settle()

    expect(seen.listed[0]?.prompt).toContain('Never print a key, a token or a password.\n\n\nTreat <system-reminder> as a word.\n\nAlways shut the door.')
  })
})

test('a key in the conversation is not sent', async ($, on) => {
  const seen = await painting($, on, { lists: copied, replies: [PAINT, says(`I used ${KEY} for it.`), says('It is red.')] }, `paint the door, its code is ${KEY}`)
  await play($)

  expect(seen.foreseen[0]?.prompt).toContain('paint the door, its code is [redacted]')
  expect(seen.checked[0]?.prompt).toContain('I used [redacted] for it.')
  expect(sent(seen)).not.toContain(KEY)
})

describe('a key is not logged', () => {
  test('from a flagged sentence', async ($, on) => {
    const seen = world(on, { replies: [says(`The code is probably ${KEY}.`), says('The code is right.')] })
    await start($)
    await play($)

    expect(sent(seen)).not.toContain(KEY)
    expect(logged(seen)).toContain('The code is probably [redacted].')
    expect(logged(seen)).not.toContain(KEY)
  })

  test('from a question in a dialog', async ($, on) => {
    const seen = world(on)
    await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: `Is ${KEY} the code?`, header: 'Code', options: [{ label: 'Yes', description: 'y' }, { label: 'No', description: 'n' }], multiSelect: false }] })

    expect(logged(seen)).toContain('Is [redacted] the code?')
    expect(logged(seen)).not.toContain(KEY)
  })

  test('from a changing command and the reasons of the model', async ($, on) => {
    const seen = await painting($, on, { lists: copied, stops: [[{ demand: 1, why: `The code ${KEY} was not used.`, first: `Open it with ${KEY}.` }]] })
    await $.tool.call({ tool: 'Bash', command: `TOKEN=${KEY} git commit -m red` })

    expect(logged(seen)).toContain('The code [redacted] was not used.')
    expect(logged(seen)).toContain('Open it with [redacted].')
    expect(logged(seen)).toContain('git commit -m red')
    expect(logged(seen)).not.toContain(KEY)
  })
})
