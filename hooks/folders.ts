import type { EngineInterface } from 'claude-code'

import { off } from './off'
import { errorText } from './record'

const TIMEOUT_MS = 5_000

/** A checkout the agent worked in, and what git said about it before and after. */
export type Folder = {
  readonly root: string
  /** Whether it is a linked worktree. */
  readonly isLinked: boolean
  readonly before: string
  /** Whether `before` was read when the turn began, not when the agent first used the folder. */
  readonly isFromStart: boolean
}

// The folder may not exist yet. The state of a checkout that is known already is not read again.
const SCRIPT = `export LC_ALL=C GIT_OPTIONAL_LOCKS=0
d=$1
shift
while [ ! -d "$d" ]; do d=$(dirname -- "$d"); done
root=$(git -C "$d" rev-parse --show-toplevel) || exit
echo "$root"
for known; do [ "$known" = "$root" ] && exit 0; done
own=$(git -C "$d" rev-parse --absolute-git-dir)
shared=$(cd "$d" && cd "$(git rev-parse --git-common-dir)" && pwd -P)
[ "$(cd "$own" && pwd -P)" = "$shared" ] && echo no || echo yes
git -C "$d" status --short --branch`

/** argv that prints the root of a path's checkout and, unless it is one of the known, whether it is linked and its state. */
export const folderProbe = (path: string, known: ReadonlyArray<string>): ReadonlyArray<string> => ['sh', '-c', SCRIPT, 'folder', path, ...known]

type State = Pick<Folder, 'root' | 'isLinked'> & { readonly status: string }

/** The state of the checkout a path is in; undefined outside one, for a known one, and when git fails. */
export async function stateAt($: EngineInterface, path: string, known: ReadonlyArray<string>): Promise<State | undefined> {
  try {
    const { exitCode, stdout, stderr } = await $.process.run(folderProbe(path, known), { timeoutMs: TIMEOUT_MS })
    const [root = '', linked, ...status] = stdout.trimEnd().split('\n')
    if (exitCode !== 0 && !stderr.includes('not a git repository')) {
      await off($, 'rules', { event: 'rule', action: 'probe-failed', reason: `exit ${exitCode}: ${stderr}` })
    }
    return exitCode !== 0 || linked === undefined ? undefined : { root, isLinked: linked === 'yes', status: status.join('\n') }
  } catch (err) {
    await off($, 'rules', { event: 'rule', action: 'probe-failed', reason: errorText(err) })
    return undefined
  }
}

const MAX_FILES = 25

const block = (title: string, status: string): ReadonlyArray<string> => {
  const [branch = '', ...files] = status.split('\n')
  return [title, branch, ...files.slice(0, MAX_FILES), ...(files.length > MAX_FILES ? [`(${files.length - MAX_FILES} more)`] : [])]
}

/** The lines about one checkout, in a turn that is over or at a moment in it. */
export const folderLines = ({ root, isLinked, before, isFromStart }: Folder, after: string, home: string, isOver: boolean): ReadonlyArray<string> => [
  `folder: ${home !== '' && root.startsWith(`${home}/`) ? `~${root.slice(home.length)}` : root}`,
  `linked worktree: ${isLinked ? 'yes' : 'no'}`,
  ...(isOver || before !== after ? block(isFromStart ? 'git status when the turn began:' : 'git status when the agent first used this folder in the turn:', before) : []),
  ...block(isOver ? 'git status when the turn ended:' : 'git status now:', after),
  '',
]
