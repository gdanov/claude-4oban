import type { ToolCallArgs } from 'claude-code'

import { commandsOf, type Words } from './load'

/** A call the plugin looks at: the ones that can change something, and reading a file. */
export type WatchedCall = Extract<ToolCallArgs, { tool: 'Edit' | 'Write' | 'NotebookEdit' | 'Bash' | 'Agent' | 'Workflow' | 'Read' }>

/** What tells a changing call from another; a call the model is still writing has it too. */
export type CallShape = {
  readonly tool: string
  readonly file_path?: string
  readonly notebook_path?: string
  readonly command?: string
  readonly subagent_type?: string | undefined
}

/** `file` is undefined when the change is not about one file. */
export type Change = { readonly file: string | undefined }

const absolute = (cwd: string, path: string): string => (path.startsWith('/') ? path : `${cwd}/${path}`)

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/

const isGitChange = ([name, ...args]: Words): boolean => {
  const verb = args.find((arg, i) => !arg.startsWith('-') && !GIT_VALUED.test(args[i - 1] ?? ''))
  return name === 'git' && /^(?:commit|merge|push|rebase)$/.test(verb ?? '') && !args.includes('--dry-run')
}

const INSTALLER = /^(?:npm|pnpm|yarn|bun|pip3?|uv|pipx|poetry|cargo|gem|brew|apt|apt-get)$/

const isInstall = ([name = '', ...args]: Words): boolean => {
  const said = args.filter(arg => !arg.startsWith('-')).slice(0, 3)
  return INSTALLER.test(name) && said[0] !== 'run' && said.some(arg => /^(?:i|ci|install|add)$/.test(arg))
}

const isEditInPlace = ([name = '', ...args]: Words): boolean =>
  /^g?sed$/.test(name) && args.some(arg => /^(?:-[A-Za-z]*i|--in-place)/.test(arg))

const shellChange = (command: string, cwd: string): Change | undefined => {
  const commands = commandsOf(command)
  const edited = commands.find(isEditInPlace)?.at(-1)
  return commands.some(words => isGitChange(words) || isInstall(words))
    ? { file: undefined }
    : edited === undefined
      ? undefined
      : { file: absolute(cwd, edited) }
}

const READ_ONLY_AGENTS: ReadonlyArray<string> = ['Explore', 'Plan', 'claude-code-guide']

/** Whether an agent of this type only reads. */
export const isReader = (type: string | undefined): boolean => READ_ONLY_AGENTS.includes(type ?? '')

/** What a call changes; undefined when it changes nothing. */
export const changeOf = (e: CallShape, cwd: string): Change | undefined => {
  const file = e.tool === 'NotebookEdit' ? e.notebook_path : e.file_path
  switch (e.tool) {
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return file === undefined ? undefined : { file: absolute(cwd, file) }
    case 'Bash':
      return shellChange(e.command ?? '', cwd)
    case 'Agent':
      return isReader(e.subagent_type) ? undefined : { file: undefined }
    case 'Workflow':
      return { file: undefined }
    default:
      return undefined
  }
}

const FIELDS = ['file_path', 'notebook_path', 'command', 'subagent_type'] as const

/** A call the model has written, with the fields that matter here. */
export const shapeOf = (tool: string, input: unknown): CallShape => {
  const given = new Map<string, unknown>(typeof input === 'object' && input !== null ? Object.entries(input) : [])
  return { tool, ...Object.fromEntries(FIELDS.flatMap(name => (typeof given.get(name) === 'string' ? [[name, given.get(name)]] : []))) }
}

const MAX_LENGTH = 120

const clipped = (s: string): string => (s.length <= MAX_LENGTH ? s : `${s.slice(0, MAX_LENGTH)}…`)

/** A call in a few words, for the list of what the agent did; undefined for one that is not on it. */
export const actionOf = (e: WatchedCall): string | undefined => {
  switch (e.tool) {
    case 'Edit':
    case 'Write':
      return clipped(`changed ${e.file_path}`)
    case 'NotebookEdit':
      return clipped(`changed ${e.notebook_path}`)
    case 'Bash':
      return clipped(`ran ${e.command.replace(/\s+/g, ' ').trim()}`)
    default:
      return undefined
  }
}
