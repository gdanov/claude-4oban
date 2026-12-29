import { flat, shortened } from './clean'

type Fields = Readonly<Record<string, unknown>>

/** How a call went; the tool ran without an error when it is absent. */
export type Mark = 'refused' | 'failed' | 'error'

const MARKS: Readonly<Record<Mark, string>> = {
  refused: ' [refused, did not run]',
  failed: ' [failed, changed nothing]',
  error: ' [ran, and ended with an error]',
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

export const folderOf = (file: string): string => file.slice(0, Math.max(file.lastIndexOf('/'), 0))

/** A path as the user would write it: below the working folder, or below their home. */
export const shortPath = (path: string, cwd: string, home: string): string =>
  cwd !== '' && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : home !== '' && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path

const PATHS = ['file_path', 'notebook_path', 'path']
const SUBJECTS = ['description', 'skill', 'query', 'url', 'pattern', 'name', 'title', 'prompt']

const questionsIn = (v: unknown): ReadonlyArray<string> =>
  Array.isArray(v) ? v.map((q: unknown) => (typeof q === 'object' && q !== null && 'question' in q ? flat(text(q.question)) : '')) : []

const subjectOf = (tool: string, input: Fields, cwd: string, home: string): string => {
  const path = PATHS.map(key => text(input[key])).find(p => p !== '')
  const pattern = shortened(flat(text(input['pattern'])), 80)
  return tool === 'Bash'
    ? shortened(flat(text(input['command'])), 260)
    : tool === 'AskUserQuestion'
      ? shortened(questionsIn(input['questions']).join(' | '), 500)
      : path !== undefined
        ? `${shortPath(path, cwd, home)}${pattern === '' ? '' : ` "${pattern}"`}`
        : shortened(flat(SUBJECTS.map(key => text(input[key])).find(s => s !== '') ?? JSON.stringify(input)), 200)
}

/** One line about a call: the tool, what it was about, and how it went. */
export const actLine = (tool: string, input: Fields, at: { readonly cwd: string; readonly home: string }, mark?: Mark): string =>
  `${tool === 'NotebookEdit' ? 'Edit' : tool}: ${subjectOf(tool, input, at.cwd, at.home)}${mark === undefined ? '' : MARKS[mark]}`

const LOOKS = /^(Read|Grep|Glob|ToolSearch|WebSearch|WebFetch|TaskOutput|LS)\b/
const MAX_ACTS = 90

/** The lines without repeats. When there are too many, the ones that only look something up go first, then the middle. */
export const fitted = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const once = lines.filter((line, i) => line !== lines[i - 1])
  const doing = once.length <= MAX_ACTS ? once : once.filter(line => !LOOKS.test(line))
  return doing.length <= MAX_ACTS ? doing : [...doing.slice(0, MAX_ACTS / 2), `(${doing.length - MAX_ACTS} more actions left out here)`, ...doing.slice(-MAX_ACTS / 2)]
}

const CHANGERS = ['Edit', 'Write', 'NotebookEdit', 'EnterWorktree', 'ExitWorktree']

/** What the engine answered to a call. */
type Done = { readonly deny?: string | undefined; readonly isError?: boolean | undefined; readonly isReadOnly?: boolean | undefined; readonly text?: string | undefined }

/** Whether the error of a call says that it never started. A shell command that ran gives its exit code first. */
const isBarred = (tool: string, error: string): boolean =>
  /^PreToolUse:\S+ hook error/.test(error) || (tool === 'Bash' && error !== '' && !/^Exit code \d/.test(error))

/** How a call went, from what the engine answered. */
export const markOf = (tool: string, done: Done): Mark | undefined =>
  done.deny !== undefined || (done.isError === true && isBarred(tool, done.text ?? '')) ? 'refused' : done.isError !== true ? undefined : tool === 'Bash' ? 'error' : 'failed'

/** Whether a line is about something that happened, not about a call that was refused or failed. */
export const isDone = (line: string): boolean => !line.endsWith(MARKS.refused) && !line.endsWith(MARKS.failed)

/** Whether a call changed something, or ran a command or a tool the engine does not mark as reading only. */
export const isChanging = (tool: string, done: Done): boolean =>
  markOf(tool, done) !== 'refused' && done.isReadOnly !== true && (tool === 'Bash' || tool.startsWith('mcp__') || (CHANGERS.includes(tool) && done.isError !== true))

/** The rule files and notes a call read or named. */
export const filesNamed = (tool: string, input: Fields): ReadonlyArray<string> =>
  tool === 'Read' ? [text(input['file_path'])] : tool === 'Bash' ? [...text(input['command']).matchAll(/[\w./~-]+\.md\b/g)].map(([file]) => file) : []
