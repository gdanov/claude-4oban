/** A command and its arguments. */
export type Words = ReadonlyArray<string>

// Heredoc bodies and continuations are data or layout, not commands.
const clean = (command: string) =>
  command
    .replace(/\\\n/g, ' ')
    .replace(/(<<-?\s*(['"]?)([A-Za-z_]\w*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3(?![^\n])/g, '$1')

const TOKEN =
  /'[^']*'?|"(?:\\[\s\S]|[^"\\])*"?|\\[\s\S]|(?<![^\s;&|()])#[^\n]*|\d*(?:>>?|<+)&?|&>>?|&&|\|\||[;&|()\n`]|[ \t]+|[^\s'"\\;&|()<>`]+/g

const SEPARATOR = /^(?:&&|\|\||[;&|()\n`])$/
const REDIRECT = /^(?:\d*(?:>>?|<+)&?|&>>?)$/
const INTO_FILE = />$/

type Scan = {
  done: ReadonlyArray<Words>
  words: Words
  word: string | undefined
  /** The files the output goes to. */
  written: ReadonlyArray<string>
  /** The redirect whose target comes next. */
  redirect: string | undefined
}

const endWord = ({ done, words, word, written, redirect }: Scan): Scan => ({
  done,
  words: word === undefined || redirect !== undefined ? words : [...words, word],
  word: undefined,
  written: word === undefined || !INTO_FILE.test(redirect ?? '') ? written : [...written, word],
  redirect: word === undefined ? redirect : undefined,
})

const unquote = (token: string) =>
  token.startsWith("'")
    ? token.slice(1, token.endsWith("'") ? -1 : undefined)
    : token.startsWith('"')
      ? token.slice(1, token.endsWith('"') ? -1 : undefined).replace(/\\(["\\$`])/g, '$1')
      : token.replace(/^\\/, '')

const step = (scan: Scan, token: string): Scan =>
  token.startsWith('#')
    ? scan
    : /^[ \t]+$/.test(token)
      ? endWord(scan)
      : SEPARATOR.test(token)
        ? {
            done: [...scan.done, endWord(scan).words],
            words: [],
            word: undefined,
            written: endWord(scan).written,
            redirect: undefined,
          }
        : REDIRECT.test(token)
          ? { ...endWord(scan), redirect: token }
          : { ...scan, word: (scan.word ?? '') + unquote(token) }

const NOTHING: Scan = { done: [], words: [], word: undefined, written: [], redirect: undefined }

const scanned = (command: string): Scan => endWord((clean(command).match(TOKEN) ?? []).reduce(step, NOTHING))

const segments = (command: string): ReadonlyArray<Words> => {
  const { done, words } = scanned(command)

  return [...done, words]
}

/** The files a shell line sends output to, in order. */
export const redirectsOf = (command: string): ReadonlyArray<string> => scanned(command).written.filter(file => !file.startsWith('/dev/'))

const TEST_FILE =
  /(?:[._](?:test|spec|e2e)(?:\.[cm]?[jt]sx?)?|\.eval\.[cm]?[jt]sx?|(?:^|\/)(?:tests?|__tests__|e2e)\/[^*]*\.[cm]?[jt]sx?)(?::\d+)*$/

const isQuery = (args: Words) =>
  args.some(arg => /^(?:--version|--help|-h|--list|--listTests|--showConfig)$/.test(arg))

const VALUED =
  /^(?:-c|-r|-t|--config|--root|--dir|--cwd|--outputFile|--project|--reporter|--preload|--exclude|--testNamePattern)$/

// Test files and no directory beside them.
const isTargeted = (args: Words) => {
  const targets = args.filter(
    (arg, index) => !arg.startsWith('-') && !VALUED.test(args[index - 1] ?? ''),
  )
  const isFile = (arg: string) => !arg.includes('*') && TEST_FILE.test(arg)

  return targets.some(isFile) && targets.every(arg => isFile(arg) || !arg.includes('/'))
}

const isChangedOnly = (args: Words) =>
  args[0] === 'related' ||
  args.some(arg => /^(?:--changed|--onlyChanged|-o|--findRelatedTests)(?:=|$)/.test(arg))

const isSuite = (args: Words) => !isQuery(args) && !isChangedOnly(args) && !isTargeted(args)

const isLoadRun = (args: Words) =>
  !isQuery(args) && !['-v', 'version', 'help', 'inspect'].includes(args[0] ?? '')

const RUNNERS: Record<string, (args: Words) => boolean> = {
  vitest: args => isSuite(args) && !['list', '-v', 'init'].includes(args[0] ?? ''),
  jest: args => isSuite(args) && args[0] !== '-v',
  playwright: args => args[0] === 'test' && isSuite(args),
  k6: isLoadRun,
  autocannon: isLoadRun,
  wrk: isLoadRun,
  stress: isLoadRun,
  'stress-ng': isLoadRun,
  turbo: args =>
    !isQuery(args) &&
    !args.some(arg => arg.startsWith('--dry')) &&
    args.some(arg => /^(?:test|build|typecheck|type-check|gate|e2e)(?::.*)?$/.test(arg)),
}

const isRunner = (name: string) => Object.hasOwn(RUNNERS, name)

const SUITE_SCRIPT =/^(?!test:(?:related|changed|affected))(?:test|gate|e2e)(?::.*)?$/
const PACKAGE_SCRIPT = /^(?:build|typecheck|type-check)(?::.*)?$/

// Drops leading flags, and the value of each flag that takes one.
const afterFlags = (words: Words, valued: RegExp): Words => {
  const at = words.findIndex(
    (word, index) => !word.startsWith('-') && !valued.test(words[index - 1] ?? ''),
  )

  return at < 0 ? [] : words.slice(at)
}

const PACKAGE_FLAGS = /^(?:-C|-F|--dir|--filter|--cwd|--prefix|-w|--workspace|--reporter)$/

const isScript = (name: string, args: Words, isEverywhere: boolean) =>
  (SUITE_SCRIPT.test(name) && (isEverywhere ? !isQuery(args) : isSuite(args))) ||
  (isEverywhere && PACKAGE_SCRIPT.test(name) && !isQuery(args))

const isPackageManager = (manager: string, args: Words): boolean => {
  const rest = afterFlags(args, PACKAGE_FLAGS)
  const isRun = rest[0] === 'run' || rest[0] === 'run-script'
  const target = isRun ? afterFlags(rest.slice(1), PACKAGE_FLAGS) : rest
  const [name = '', ...scriptArgs] = target
  const flags = args.slice(0, args.length - scriptArgs.length)
  const isEverywhere = flags.some(
    (flag, index) =>
      /^(?:-r|--recursive|--workspaces)$/.test(flag) ||
      (/^(?:-F|--filter)(?:=|$)/.test(flag) && `${flag} ${flags[index + 1]}`.includes('*')),
  )

  return ['exec', 'dlx', 'x'].includes(name)
    ? isRunning(afterFlags(scriptArgs, PACKAGE_FLAGS))
    : isScript(name, scriptArgs, isEverywhere) ||
        (manager !== 'npm' && isRunner(name) && isRunning(target))
}

const isBun = (args: Words): boolean => {
  const rest = afterFlags(args, PACKAGE_FLAGS)
  const [name = '', ...others] = rest
  const isFiltered = args
    .slice(0, args.length - others.length)
    .some(arg => /^(?:--filter|--workspaces)/.test(arg))

  return name === 'test'
    ? isSuite(others)
    : name === 'x'
      ? isRunning(afterFlags(others, PACKAGE_FLAGS))
      : name === 'run'
        ? isBunScript(afterFlags(others, PACKAGE_FLAGS), isFiltered)
        : isBunScript(rest, isFiltered)
}

const isBunScript = ([name = '', ...args]: Words, isEverywhere: boolean) =>
  isScript(name, args, isEverywhere) || (isRunner(name) && isRunning([name, ...args]))

// How many words a wrapper takes before the command it runs.
const wrapperLength = (name: string, args: Words): number | undefined => {
  const flags = args.length - afterFlags(args, /^(?:-n|-k|-s|-u|--signal|--kill-after|-p|--package)$/).length

  return /^(?:\w+=.*|do|then|else|elif|if|while|until|!|\{|\$)$/.test(name)
    ? 0
    : ['time', 'nohup', 'env', 'nice', 'sudo', 'exec', 'command', 'npx', 'bunx', 'xargs', 'stdbuf', 'caffeinate', 'corepack'].includes(name)
      ? flags
      : name === 'timeout' || name === 'gtimeout'
        ? flags + 1
        : name === 'direnv' && args[0] === 'exec'
          ? 2
          : name === 'mise' && args[0] === 'exec'
            ? args.indexOf('--') + 1 || 1
            : undefined
}

const isRunningScript = ([path = '', ...args]: Words) => {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[cm]?js$/, '')

  return isRunner(name) && isRunning([name, ...args])
}

const isRunning = (words: Words): boolean => {
  const [first = '', ...args] = words
  const name = /^\w+=/.test(first) ? first : first.slice(first.lastIndexOf('/') + 1).replace(/(?<=.)@[\w.^~-]+$/, '')
  const skipped = wrapperLength(name, args)

  return skipped !== undefined
    ? isRunning(args.slice(skipped))
    : name === 'node'
      ? isRunningScript(afterFlags(args, /^(?:-r|--require|--import|--loader)$/))
      :/^(?:ba|z)?sh$/.test(name)
      ? /^-\w*c$/.test(args[0] ?? '') && isHeavy(args[1] ?? '')
      : name === 'pnpm' || name === 'npm' || name === 'yarn'
        ? isPackageManager(name, args)
        : name === 'bun'
          ? isBun(args)
          : isRunner(name) && (RUNNERS[name]?.(args) ?? false)
}

const unwrapped = ([first = '', ...args]: Words): ReadonlyArray<Words> => {
  const name = /^\w+=/.test(first) ? first : first.slice(first.lastIndexOf('/') + 1)
  const skipped = wrapperLength(name, args)

  return skipped !== undefined
    ? unwrapped(args.slice(skipped))
    : /^(?:ba|z)?sh$/.test(name) && /^-\w*c$/.test(args[0] ?? '')
      ? commandsOf(args[1] ?? '')
      : name === ''
        ? []
        : [[name, ...args]]
}

/** The commands of a shell line in order, each without the wrappers and variables before it. */
export const commandsOf = (command: string): ReadonlyArray<Words> => segments(command).flatMap(unwrapped)

const TESTERS = /^(?:bun|pnpm|npm|yarn|node|turbo|deno|cargo|go|make|claude|vitest|jest|playwright|pytest)(?:@|$)/
const TEST_WORD = /^(?:\S*\/)?(?:vitest|jest|pytest)(?:@\S+|\.[cm]?js)?$|^(?:test|gate|e2e)(?::.*)?$/

const isTesting = (words: Words) => TESTERS.test(words[0] ?? '') && words.some(word => TEST_WORD.test(word)) && !isQuery(words)

/** Which tests a shell line runs: a whole suite, some of them, or none. */
export const testsIn = (command: string): 'all' | 'some' | undefined => {
  const runs = commandsOf(command).filter(isTesting)
  return runs.length === 0 ? undefined : runs.some(isRunning) ? 'all' : 'some'
}

/** Whether a Bash command starts a whole test suite, a build of all packages, or a load test on this host. */
export const isHeavy = (command: string): boolean => segments(command).some(isRunning)
