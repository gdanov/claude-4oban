import { expect, test } from 'claude-code/testing'

import { calls, human, instruct, play, says, start, world } from './world'

test('a heavy command runs, and the agent is reminded of the shared CPU', async ($, on) => {
  const seen = world(on)

  const done = await $.tool.call({ tool: 'Bash', command: 'bun test' })

  expect(done.deny).toBeUndefined()
  expect(seen.ran).toEqual(['Bash'])
  expect(done.context?.join('\n')).toContain('share the CPU')
  expect(seen.entries).toMatchObject([{ event: 'bash', action: 'reminded' }])
})

test('a light command and a heavy one that was refused get no reminder', async ($, on) => {
  const seen = world(on, { outcome: (_, first) => (first === 'bun test' ? { deny: 'not allowed' } : undefined) })

  expect((await $.tool.call({ tool: 'Bash', command: 'git status' })).context).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'bun test' })).context).toBeUndefined()
  expect(seen.entries).toEqual([])
})

test('the plugin refuses no change and starts no program', async ($, on) => {
  const changes = [
    calls('Write', { file_path: '/work/app/a.ts' }),
    calls('Bash', { command: 'git commit -m x' }),
    calls('Bash', { command: 'bun test' }),
    calls('Bash', { command: 'npm install x' }),
    calls('Agent', { description: 'Build it' }),
  ]
  const seen = world(on, {
    lists: () => [{ quote: 'Always shut the door behind you.', step: '', broken: '', except: '' }],
    stops: [[{ demand: 1, why: 'It is open.', first: 'Shut it.' }]],
    replies: [...changes, says('Done.'), says('Done.')],
  })
  await start($)
  await instruct($, { '/home/t/.claude/rules/doors.md': 'Always shut the door behind you.' })
  await seen.settle()
  await human($, 'why is the door open?')

  const turn = await play($)

  expect(turn.calls.map(c => c.denied).filter(Boolean)).toEqual([])
  expect(seen.ran).toEqual(['Write', 'Bash', 'Bash', 'Bash', 'Agent'])
  expect(seen.programs).toEqual([])
})
