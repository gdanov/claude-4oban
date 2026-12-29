import { describe, expect, test } from 'claude-code/testing'

import { actLine, filesNamed, fitted, isChanging, markOf, shortPath } from '../hooks/acts'
import { isSameBreach } from '../hooks/breaches'
import { type Breach, briefOf, type Evidence } from '../hooks/brief'
import { cleaned, flat, shortened } from '../hooks/clean'
import { bodyOf, checklistOf, demandsIn, keyOf } from '../hooks/demands'
import { folderLines } from '../hooks/folders'
import { saidInRefusal } from '../hooks/talk'

const AT = { cwd: '/work/app', home: '/home/t' }
const NOTHING: Evidence = { rows: [], from: 0, isStarted: false, notes: [], known: [], acts: [], draft: 'Done.', state: [], earlier: [], disputes: [] }
const said = (evidence: Partial<Evidence>): string => briefOf({ ...NOTHING, ...evidence }).text.split('<user_said>\n')[1]?.split('\n</user_said>')[0] ?? ''

describe('a line about a call', () => {
  const lines: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>, string]> = [
    ['Bash', { command: 'ls  -la\n  x', description: 'List' }, 'Bash: ls -la x'],
    ['Edit', { file_path: '/work/app/src/a.ts', old_string: 'x' }, 'Edit: src/a.ts'],
    ['NotebookEdit', { notebook_path: '/home/t/n.ipynb' }, 'Edit: ~/n.ipynb'],
    ['Grep', { path: '/work/app/src', pattern: 'a  b' }, 'Grep: src "a b"'],
    ['Agent', { prompt: 'long', description: 'Look around' }, 'Agent: Look around'],
    ['Skill', { skill: 'ship' }, 'Skill: ship'],
    ['mcp__x__y', { id: 7 }, 'mcp__x__y: {"id":7}'],
    ['AskUserQuestion', { questions: [{ question: 'One?' }, { question: 'Two?' }] }, 'AskUserQuestion: One? | Two?'],
  ]
  for (const [tool, input, line] of lines) test(line, () => expect(actLine(tool, input, AT)).toBe(line))

  test('a long command loses its middle', () => {
    const line = actLine('Bash', { command: `${'a '.repeat(150)}${'z '.repeat(150)}` }, AT)
    expect(line).toBe(`Bash: ${'a '.repeat(78)} […] ${' z'.repeat(52)}`)
  })

  test('says how the call went', () => {
    expect(markOf('Bash', { deny: 'no' })).toBe('refused')
    expect(markOf('Bash', { isError: true })).toBe('error')
    expect(markOf('Edit', { isError: true })).toBe('failed')
    expect(markOf('Edit', {})).toBeUndefined()
  })

  test('knows a command that never started by its answer: one that ran gives its exit code', () => {
    const stopped = ['PreToolUse:Bash hook error: [check.sh] no', '<tool_use_error>Blocked: sleep 9</tool_use_error>', 'Permission for this action was denied by the classifier.', "The user doesn't want to proceed with this tool use."]
    expect(stopped.map(text => markOf('Bash', { isError: true, text }))).toEqual(stopped.map(() => 'refused'))
    expect(markOf('Bash', { isError: true, text: 'Exit code 2\nno such file' })).toBe('error')
    expect(markOf('mcp__x__y', { isError: true, text: 'PreToolUse:mcp__x__y hook error: no' })).toBe('refused')
    expect(markOf('mcp__x__y', { isError: true, text: 'timed out' })).toBe('failed')
  })
})

test('what counts as a change', () => {
  const changing = [isChanging('Edit', {}), isChanging('Bash', {}), isChanging('Bash', { isError: true }), isChanging('mcp__x__y', {}), isChanging('EnterWorktree', {})]
  const others = [
    isChanging('Edit', { isError: true }),
    isChanging('Edit', { deny: 'no' }),
    isChanging('Bash', { isError: true, text: 'PreToolUse:Bash hook error: no' }),
    isChanging('mcp__x__y', { isError: true, text: 'PreToolUse:mcp__x__y hook error: no' }),
    isChanging('Bash', { isReadOnly: true }),
    isChanging('mcp__x__y', { isReadOnly: true }),
    isChanging('Read', {}),
    isChanging('Agent', {}),
    isChanging('AskUserQuestion', {}),
  ]
  expect(changing).toEqual([true, true, true, true, true])
  expect(others).toEqual(others.map(() => false))
})

describe('a long list of actions', () => {
  const many = (n: number, line: string) => Array.from({ length: n }, (_, i) => `${line} ${i}`)

  test('has no repeats in a row', () => expect(fitted(['a', 'a', 'b', 'a'])).toEqual(['a', 'b', 'a']))

  test('keeps 90, and loses the look-ups first', () => {
    const all = [...many(60, 'Read: a'), ...many(60, 'Edit: b')]
    expect(fitted(many(90, 'Read: a'))).toHaveLength(90)
    expect(fitted(all)).toEqual(many(60, 'Edit: b'))
  })

  test('loses its middle when there are too many changes', () => {
    const kept = fitted(many(100, 'Edit: b'))
    expect(kept).toHaveLength(91)
    expect(kept[45]).toBe('(10 more actions left out here)')
    expect(kept.at(-1)).toBe('Edit: b 99')
  })
})

test('paths are short below the folder and the home, and only there', () => {
  expect(['/work/app/a.ts', '/home/t/a.ts', '/work/apple/a.ts', '/home/tim/a.ts'].map(path => shortPath(path, AT.cwd, AT.home))).toEqual(['a.ts', '~/a.ts', '/work/apple/a.ts', '/home/tim/a.ts'])
  expect(shortPath('/a.ts', '', '')).toBe('/a.ts')
})

test('files are named by reading them, and by a command with their name', () => {
  expect(filesNamed('Read', { file_path: '/a.ts' })).toEqual(['/a.ts'])
  expect(filesNamed('Bash', { command: 'cat ~/x/a.md b.md | grep c.txt' })).toEqual(['~/x/a.md', 'b.md'])
  expect(filesNamed('Edit', { file_path: '/a.ts' })).toEqual([])
})

describe('what looks like a secret is cut out', () => {
  const secrets = [
    ['a key block', `x -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY----- y`, 'x [redacted] y'],
    ['a token by its shape', `use ${'sk-'}${'a1b2'.repeat(6)} now`, 'use [redacted] now'],
    ['a value by its name', 'password: hunter2222 then', 'password: [redacted] then'],
    ['a long hash', `at ${'0a'.repeat(20)}.`, 'at [redacted].'],
  ] as const
  for (const [name, text, clean] of secrets) test(name, () => expect(cleaned(text)).toBe(clean))

  test('plain words stay', () => expect(flat('the key  is\nthat it works')).toBe('the key is that it works'))
  test('what the engine added goes', () => expect(cleaned('go <system-reminder>secret</system-reminder>on')).toBe('go on'))
  test('a short text stays whole', () => expect(shortened('abc', 3)).toBe('abc'))
})

describe('what the user said', () => {
  test('a short reply names what it answers, a long one does not', () => {
    const agent = { by: 'agent' as const, text: 'Shall I?' }
    expect(said({ rows: [agent, { by: 'user', text: 'yes' }], from: 9 })).toBe('- yes (replying to the agent\'s message that ended: "Shall I?")')
    expect(said({ rows: [agent, { by: 'user', text: `${'x '.repeat(29)}xx` }], from: 9 })).toBe(`- ${'x '.repeat(29)}xx`)
    expect(said({ rows: [{ by: 'user', text: 'yes' }], from: 9 })).toBe('- yes')
  })

  test('the oldest messages go when there are too many', () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ by: 'user' as const, text: `${i} ${'x '.repeat(850)}x` }))
    const lines = said({ rows, from: 9 }).split('\n')
    expect(lines[0]).toBe('(2 older messages left out)')
    expect(lines[1]?.startsWith('- 2 x')).toBe(true)
    expect(lines).toHaveLength(8)
  })

  test('words typed into a refusal are theirs', () => {
    expect(saidInRefusal("The user doesn't want to proceed with this tool use. To tell you how to proceed, the user said:\nnot like this")).toBe('not like this')
    expect(saidInRefusal('The command is not allowed.')).toBeUndefined()
    expect(saidInRefusal(undefined)).toBeUndefined()
  })
})

test('blocks without content are left out', () => {
  const { text } = briefOf(NOTHING)
  expect(['memory_notes', 'read_before', 'earlier_check'].filter(tag => text.includes(tag))).toEqual([])
})

test('the state of a folder has at most 25 files', () => {
  const status = ['## home', ...Array.from({ length: 27 }, (_, i) => `?? ${i}.txt`)].join('\n')
  const lines = folderLines({ root: '/home/t/x', isLinked: true, before: '## home', isFromStart: true }, status, '/home/t', true)
  expect(lines.slice(0, 6)).toEqual(['folder: ~/x', 'linked worktree: yes', 'git status when the turn began:', '## home', 'git status when the turn ended:', '## home'])
  expect(lines.at(-2)).toBe('(2 more)')
  expect(lines).toHaveLength(6 + 25 + 2)
})

describe('a list of demands', () => {
  test('is the same for the same text, whatever the engine strips from it', () => {
    expect(keyOf(bodyOf('---\na: b\n---\n# A\n<!-- x -->\nb'))).toBe(keyOf(bodyOf('# A\n\nb')))
    expect(keyOf('# A')).not.toBe(keyOf('# B'))
  })

  test('takes no quote that is too short or has another shape', () => {
    const body = 'Always close the door. Do it.'
    expect(demandsIn([{ quote: 'Do it.' }, { quote: 7 }, 'x', { quote: 'Always close the door.', step: 1 }], body)).toEqual([{ quote: 'Always close the door.', step: '', except: '' }])
    expect(demandsIn('none', body)).toBeUndefined()
  })

  test('has a sentence that is named twice where it is named last, with what was said first', () => {
    const body = 'Always close the door.\n\nNever paint the walls.'
    const list = [{ quote: 'close the door', step: 's', except: '' }, { quote: 'Never paint the walls.', step: '', except: '' }, { quote: 'Always close', step: 't', except: '' }]
    expect(checklistOf([{ path: 'a', body, isShared: true, list }]).demands.map(({ quote, step }) => [quote, step])).toEqual([
      ['Never paint the walls.', ''],
      ['Always close the door.', 's'],
    ])
  })

  test('names a sentence once, and a copy of a file not at all', () => {
    const list = [{ quote: 'close the door', step: 's', except: '' }, { quote: 'Always close', step: 't', except: '' }]
    const file = { path: 'a', body: 'Always close the door.', isShared: true, list }
    expect(checklistOf([file, { ...file, path: 'b' }]).shared).toBe('<file path="a">\n1. "Always close the door." (when: s)\n</file>')
  })
})

describe('a demand that is part of a bullet or a paragraph', () => {
  const listed = (body: string, quotes: ReadonlyArray<string>) => checklistOf([{ path: 'a', body, isShared: true, list: quotes.map(quote => ({ quote, step: '', except: '' })) }]).shared

  test('stands below the whole of it, once for all its demands', () => {
    const body = '# Doors\n\n- Doors are blue. When you paint one,\n  ask who owns it.\n  - Never paint at night.\n- Always close the door.\n\nThe wall stays white. Never lean on it.'
    expect(listed(body, ['When you paint one, ask who owns it.', 'Never paint at night.', 'Always close the door.', 'Never lean on it.'])).toBe(
      [
        '<file path="a">',
        'In "Doors are blue. When you paint one, ask who owns it. - Never paint at night.":',
        '  1. "When you paint one, ask who owns it."',
        '  2. "Never paint at night."',
        '3. "Always close the door."',
        'In "The wall stays white. Never lean on it.":',
        '  4. "Never lean on it."',
        '</file>',
      ].join('\n'),
    )
  })

  test('is cut in the middle when it is very long', () => {
    const [, around = ''] = listed(`Always close the door. ${'x '.repeat(900)}end.`, ['Always close the door.']).split('\n')
    expect(around.length).toBeLessThan(1_000)
    expect(around.endsWith('x end.":')).toBe(true)
  })
})

test('a breach is the same under another rule when the action is, and with another action when the rule is', () => {
  const breach: Breach = { rule: 'r', path: 'p', did: 'Edit: a', why: '', repair: '' }
  expect(isSameBreach(breach, { ...breach, rule: 'other' })).toBe(true)
  expect(isSameBreach(breach, { ...breach, did: 'Edit: b' })).toBe(true)
  expect(isSameBreach(breach, { ...breach, did: 'Edit: b', path: 'q' })).toBe(false)
})
