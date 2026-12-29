import type { EngineInterface } from 'claude-code'

const TEMP = /(?:^|\/)\.?te?mp\//

/** Whether every file is in one of the agent's own folders (scratch, drafts, `own`) or in a temp folder. A session that runs in a temp folder is no reason: below `cwd` only the rest of the path counts. */
export async function areFree($: EngineInterface, files: ReadonlyArray<string>, own: ReadonlyArray<string>, cwd: string): Promise<boolean> {
  const { scratchpadDir, draftsDir } = await $.session.info()
  const temp = await $.env.get('TMPDIR')
  const folders = [scratchpadDir, draftsDir, temp, ...own].flatMap(dir => (dir === undefined || dir === '' ? [] : [dir.replace(/\/$/, '')]))
  return files.every(file => TEMP.test(file.startsWith(`${cwd}/`) ? file.slice(cwd.length) : file) || folders.some(dir => file.startsWith(`${dir}/`)))
}
