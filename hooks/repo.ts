import type { EngineInterface } from 'claude-code'

import { off } from './off'
import { errorText } from './record'

const TIMEOUT_MS = 5_000

// The list alone reads the same when a file that was already changed is changed again.
const SCRIPT = `export LC_ALL=C GIT_OPTIONAL_LOCKS=0
git -C "$1" status --porcelain --untracked-files=all || exit
git -C "$1" diff HEAD 2>/dev/null | cksum`

/**
 * What git says about the working files of the repo a folder is in: the same
 * text twice when nothing tracked or new and not ignored changed in between.
 * Undefined outside a repo and when git fails.
 */
export async function repoState($: EngineInterface, folder: string): Promise<string | undefined> {
  try {
    const { exitCode, stdout, stderr } = await $.process.run(['sh', '-c', SCRIPT, 'state', folder], { timeoutMs: TIMEOUT_MS })
    const isExpected = exitCode === 0 || stderr.includes('not a git repository')
    if (!isExpected) await off($, 'scripts', { event: 'start', action: 'probe-failed', reason: `exit ${exitCode}: ${stderr}` })
    return exitCode === 0 ? stdout : undefined
  } catch (err) {
    await off($, 'scripts', { event: 'start', action: 'probe-failed', reason: errorText(err) })
    return undefined
  }
}
