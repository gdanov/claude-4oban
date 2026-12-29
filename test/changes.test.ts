import { describe, expect, test } from 'claude-code/testing'

import { actionOf, changeOf } from '../hooks/changes'

const CWD = '/work/app'
const bash = (command: string) => changeOf({ tool: 'Bash', command }, CWD)

describe('a changing command', () => {
  const changing = [
    'git commit -m "x"', 'git add -A && git commit -m x', 'git -C /work/app -c user.name=x commit -m x', 'GIT_EDITOR=true git commit', 'bash -c "git commit -m x"',
    'git merge topic', 'git push -u origin x', 'git rebase topic', 'pnpm add zod', 'npm ci', 'pnpm --filter web add zod', 'brew install jq', 'uv pip install x',
  ]
  for (const command of changing) test(command, () => expect(bash(command)).toEqual({ files: [] }))

  test('sed in place, with its file', () => {
    expect(bash("sed -i '' s/a/b/ src/a.ts")).toEqual({ files: ['/work/app/src/a.ts'] })
    expect(bash('sed -Ei.bak s/a/b/ /x/a.ts')).toEqual({ files: ['/x/a.ts'] })
  })

  const writing: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["printf 'two\\n' >> notes.txt && cat notes.txt", ['/work/app/notes.txt']],
    ["cat > 'my notes.txt' <<'EOF'\nrm x > y\nEOF", ['/work/app/my notes.txt']],
    ['make &> /x/log 2>&1; echo a>b', ['/x/log', '/work/app/b']],
    ['echo x | tee -a a.txt b.txt', ['/work/app/a.txt', '/work/app/b.txt']],
    ['cp a.txt b.txt', ['/work/app/b.txt']],
    ['mv a.txt b.txt', ['/work/app/a.txt', '/work/app/b.txt']],
    ['rm -r old && touch new', ['/work/app/old', '/work/app/new']],
  ]
  for (const [command, files] of writing) test(`${command}, with its files`, () => expect(bash(command)).toEqual({ files }))
})

describe('not a change', () => {
  const harmless = [
    'git status', 'git log --grep commit', 'git merge-base a b', 'git commit --dry-run', 'sed -n 1,5p a.ts', 'echo "git commit"', 'pnpm run add-user', 'npm test', 'brew list',
    'make 2>/dev/null', 'make 2>&1 | tail', 'wc -l < a.txt', "grep '> b' a.txt", 'node -e "a => b"', 'echo "rm x"',
  ]
  for (const command of harmless) test(command, () => expect(bash(command)).toBeUndefined())

  for (const subagent_type of ['Explore', 'Plan', 'claude-code-guide']) {
    test(`a ${subagent_type} agent`, () => expect(changeOf({ tool: 'Agent', subagent_type }, CWD)).toBeUndefined())
  }

  test('reading', () => expect(changeOf({ tool: 'Read', file_path: '/a' }, CWD)).toBeUndefined())
})

test('a file, a notebook, an agent and a workflow are changes', () => {
  expect(changeOf({ tool: 'Edit', file_path: 'src/a.ts' }, CWD)).toEqual({ files: ['/work/app/src/a.ts'] })
  expect(changeOf({ tool: 'Write', file_path: '/b.ts' }, CWD)).toEqual({ files: ['/b.ts'] })
  expect(changeOf({ tool: 'NotebookEdit', notebook_path: '/n.ipynb' }, CWD)).toEqual({ files: ['/n.ipynb'] })
  expect(changeOf({ tool: 'Agent' }, CWD)).toEqual({ files: [] })
  expect(changeOf({ tool: 'Workflow' }, CWD)).toEqual({ files: [] })
})

test('an action is a file changed or a command run', () => {
  expect(actionOf({ tool: 'NotebookEdit', notebook_path: '/n.ipynb', new_source: '' })).toBe('changed /n.ipynb')
  expect(actionOf({ tool: 'Bash', command: ' a\n  b ' })).toBe('ran a b')
  expect(actionOf({ tool: 'Read', file_path: '/a' })).toBeUndefined()
})
