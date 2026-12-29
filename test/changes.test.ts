import { describe, expect, test } from 'claude-code/testing'

import { actionOf, changeOf } from '../hooks/changes'

const CWD = '/work/app'
const bash = (command: string) => changeOf({ tool: 'Bash', command }, CWD)

describe('a changing command', () => {
  const changing = [
    'git commit -m "x"', 'git add -A && git commit -m x', 'git -C /work/app -c user.name=x commit -m x', 'GIT_EDITOR=true git commit', 'bash -c "git commit -m x"',
    'git merge topic', 'git push -u origin x', 'git rebase topic', 'pnpm add zod', 'npm ci', 'pnpm --filter web add zod', 'brew install jq', 'uv pip install x',
  ]
  for (const command of changing) test(command, () => expect(bash(command)).toEqual({ file: undefined }))

  test('sed in place, with its file', () => {
    expect(bash("sed -i '' s/a/b/ src/a.ts")).toMatchObject({ file: '/work/app/src/a.ts' })
    expect(bash('sed -Ei.bak s/a/b/ /x/a.ts')).toMatchObject({ file: '/x/a.ts' })
  })
})

describe('not a change', () => {
  const harmless = [
    'git status', 'git log --grep commit', 'git merge-base a b', 'git commit --dry-run', 'sed -n 1,5p a.ts', 'echo "git commit"', 'pnpm run add-user', 'npm test', 'brew list',
  ]
  for (const command of harmless) test(command, () => expect(bash(command)).toBeUndefined())

  for (const subagent_type of ['Explore', 'Plan', 'claude-code-guide']) {
    test(`a ${subagent_type} agent`, () => expect(changeOf({ tool: 'Agent', subagent_type }, CWD)).toBeUndefined())
  }

  test('reading', () => expect(changeOf({ tool: 'Read', file_path: '/a' }, CWD)).toBeUndefined())
})

test('a file, a notebook, an agent and a workflow are changes', () => {
  expect(changeOf({ tool: 'Edit', file_path: 'src/a.ts' }, CWD)).toMatchObject({ file: '/work/app/src/a.ts' })
  expect(changeOf({ tool: 'Write', file_path: '/b.ts' }, CWD)).toMatchObject({ file: '/b.ts' })
  expect(changeOf({ tool: 'NotebookEdit', notebook_path: '/n.ipynb' }, CWD)).toMatchObject({ file: '/n.ipynb' })
  expect(changeOf({ tool: 'Agent' }, CWD)).toMatchObject({ file: undefined })
  expect(changeOf({ tool: 'Workflow' }, CWD)).toMatchObject({ file: undefined })
})

test('an action is a file changed or a command run', () => {
  expect(actionOf({ tool: 'NotebookEdit', notebook_path: '/n.ipynb', new_source: '' })).toBe('changed /n.ipynb')
  expect(actionOf({ tool: 'Bash', command: ' a\n  b ' })).toBe('ran a b')
  expect(actionOf({ tool: 'Read', file_path: '/a' })).toBeUndefined()
})
