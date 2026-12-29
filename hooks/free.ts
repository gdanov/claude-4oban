import type { EngineInterface } from 'claude-code'

import { errorText, record } from './record'

const TIMEOUT_MS = 5_000

// A new file may be in a folder that does not exist yet.
const SCRIPT = `export LC_ALL=C
d=$(dirname -- "$1")
while [ ! -d "$d" ]; do d=$(dirname -- "$d"); done
git -C "$d" check-ignore --quiet -- "$1"`

/** argv that exits with 0 when git ignores the file and with 1 when it does not. */
export const ignoreProbe = (file: string): ReadonlyArray<string> => ['sh', '-c', SCRIPT, 'ignored', file]

async function isIgnored($: EngineInterface, file: string): Promise<boolean> {
  try {
    const { exitCode, stderr } = await $.process.run(ignoreProbe(file), { timeoutMs: TIMEOUT_MS })
    const isExpected = exitCode === 0 || exitCode === 1 || stderr.includes('not a git repository')
    if (!isExpected) await record($, { event: 'start', action: 'probe-failed', reason: `exit ${exitCode}: ${stderr}` })
    return exitCode === 0
  } catch (err) {
    await record($, { event: 'start', action: 'probe-failed', reason: errorText(err) })
    return false
  }
}

/** Whether a file is in one of the agent's own folders (scratch, drafts, temp, `own`), or ignored by git. */
export async function isFree($: EngineInterface, file: string, own: ReadonlyArray<string>): Promise<boolean> {
  const { scratchpadDir, draftsDir } = await $.session.info()
  const temp = await $.env.get('TMPDIR')
  const folders = [scratchpadDir, draftsDir, temp, ...own].flatMap(dir => (dir === undefined || dir === '' ? [] : [dir.replace(/\/$/, '')]))
  return folders.some(dir => file.startsWith(`${dir}/`)) || (await isIgnored($, file))
}
