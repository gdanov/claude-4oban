import type { ToolCallArgs } from 'claude-code'

import { commandsOf, redirectsOf, type Words } from './load'

/** A call the plugin looks at: the ones that can change something, and reading a file. */
export type WatchedCall = Extract<ToolCallArgs, { tool: 'Edit' | 'Write' | 'NotebookEdit' | 'Bash' | 'Agent' | 'Workflow' | 'Read' }>

/** What tells a changing call from another. */
export type CallShape = {
  readonly tool: string
  readonly file_path?: string
  readonly notebook_path?: string
  readonly command?: string
  readonly subagent_type?: string | undefined
}

/** `files` is empty when the call does not name what it changes. */
export type Change = { readonly files: ReadonlyArray<string> }

const absolute = (cwd: string, path: string): string => (path.startsWith('/') ? path : `${cwd}/${path}`)

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/

const isGit = ([name, ...args]: Words, verbs: RegExp): boolean => {
  const verb = args.find((arg, i) => !arg.startsWith('-') && !GIT_VALUED.test(args[i - 1] ?? ''))
  return name === 'git' && verbs.test(verb ?? '') && !args.includes('--dry-run')
}

const isPullRequest = ([name = '', ...args]: Words): boolean => /(?:^|-)gh$/.test(name) && args[0] === 'pr' && /^(?:create|merge)$/.test(args[1] ?? '')

/** Whether a shell line makes a commit, pushes, or opens or merges a pull request. */
export const isShipping = (command: string): boolean => commandsOf(command).some(words => isGit(words, /^(?:commit|push)$/) || isPullRequest(words))

const INSTALLER = /^(?:npm|pnpm|yarn|bun|pip3?|uv|pipx|poetry|cargo|gem|brew|apt|apt-get)$/

const isInstall = ([name = '', ...args]: Words): boolean => {
  const said = args.filter(arg => !arg.startsWith('-')).slice(0, 3)
  return INSTALLER.test(name) && said[0] !== 'run' && said.some(arg => /^(?:i|ci|install|add)$/.test(arg))
}

const isEditInPlace = ([name = '', ...args]: Words): boolean =>
  /^g?sed$/.test(name) && args.some(arg => /^(?:-[A-Za-z]*i|--in-place)/.test(arg))

const FILE_COMMAND = /^(?:cp|mv|rm|tee|touch)$/

const filesOf = (words: Words): ReadonlyArray<string> => {
  const [name = '', ...args] = words
  const named = args.filter(arg => !arg.startsWith('-'))
  return isEditInPlace(words) || name === 'cp' ? named.slice(-1) : FILE_COMMAND.test(name) ? named : []
}

/** The files a shell line names as the ones it writes, moves or removes. */
export const filesIn = (command: string, cwd: string): ReadonlyArray<string> =>
  [...redirectsOf(command), ...commandsOf(command).flatMap(filesOf)].map(file => absolute(cwd, file))

const shellChange = (command: string, cwd: string): Change | undefined => {
  const files = filesIn(command, cwd)
  return commandsOf(command).some(words => isGit(words, /^(?:commit|merge|push|rebase)$/) || isInstall(words)) ? { files: [] } : files.length === 0 ? undefined : { files }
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
      return file === undefined ? undefined : { files: [absolute(cwd, file)] }
    case 'Bash':
      return shellChange(e.command ?? '', cwd)
    case 'Agent':
      return isReader(e.subagent_type) ? undefined : { files: [] }
    case 'Workflow':
      return { files: [] }
    default:
      return undefined
  }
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
