/** The habits a closing message is searched for. */
export const KINDS = ['guess', 'handback', 'passive'] as const
export type Kind = (typeof KINDS)[number]

export type Finding = {
  /** The sentence that matched, verbatim. */
  readonly quote: string
  /** Every habit it shows, in the order of `KINDS`. */
  readonly kinds: ReadonlyArray<Kind>
}

const GUESS = [
  /\b(my (best )?guess|(as|just) a guess|a guess, not|i(['’]m| am) guessing|from memory|as far as i (know|remember|can tell)|if i (recall|remember) correctly)\b/i,
  /\b(probably|presumably|supposedly|most likely|(likely|probable|possible) (cause|fix|reason|explanation|reading)s?)\b/i,
  /\bi (think|suspect|assume|believe|assumed) (that|the|it|this|they|you|your|there|a|an|my)\b/i,
  /\bshould (now|be (fine|enough|ok|okay|fixed|safe)|work)\b/i,
  /\b(can(['’]t|not)|could(n['’]t| not)|unable to) (yet )?(confirm|verify|tell|check|measure|prove|rule out)\b/i,
  /\bfrom (general|my( own)?|prior|background) [\w ]{0,20}knowledge\b/i,
  /\bunverified\b|(\bnot|n['’]t( been)?) ((yet|been|\w+ly) )*(verified|checked|confirmed|measured|explained)\b(?! out\b)/i,
  /\b(haven['’]t|have not|didn['’]t|did not|['’]ve not) (\w+ ){0,2}(check|verif|confirm|measur|trac|look|investigat|read|test)/i,
]

/** Verbs that hand the user a step when a sentence opens with them or follows "please", "you can" and the like. */
const STEP =
  "((run (this|these|it|the|following)|check (the|that|whether|if|your|it|this)|test (it|the|this|that)|try (it|the|this|again)|look at|review (the|this|it)|open (the|a|an|this|each|your)|click|paste|press|confirm|approve|choose|pick|decide|restart|reload|refresh|re-?run|send me|show me|tell me|let me know|ask me|log ?in|sign in|copy (the|this)|install|(create|open) (a|an|the) [\\w ]*(token|key|secret|pull request))\\b|(run|open) `|open https?:|(add|set) `?[A-Z_]{4,})"

const HANDBACK = [
  new RegExp(`^(please |then |now |next, |first, )?${STEP}(?!\\*{0,2}:)`, 'i'),
  new RegExp(`\\b(please|could you|can you|you can|you could|you['’]ll (need|have) to|you (need|have|must|should|only need|just need)( to)?|and then|so) (now |then |also |just )?${STEP}`, 'i'),
  /^to [^:.]{3,80}\b(run|type|paste|open|use)( this| these| the following)?:\s*$/i,
  /\b(once|when|after|as soon as|until) you(['’]ve| have)? (decide|confirm|approve|answer|choose|pick|run|restart|open|paste|check|log|sign|give|say|tell|reply)\w*\b/i,
  /\bdecisions? (is |are )?(still )?(open|pending|left)\b|\bopen decisions?\b|\b(is|are) (yours|your (call|decision|choice))\b|\byour (call|turn|part|move)\b/i,
  /\b(what (i|you) need( from you| to do)?\b|on your side\b|needs? (you|your)\b|say \W*(go|yes|run it)\b|reply \W*\w+\W* when|if you['’]d rather i\b)/i,
]

const PASSIVE = [
  /\b(should|shall|can|may|could) i\b[^?]*\?|\b(want me to|would you like|do you (want|approve|accept|agree|prefer|need))\b/i,
  /^(which (one|option|route|way|rule|of)|choose one|pick one)\b/i,
  /\bi (can|could)\b[^.?]*\bif you(['’]d)? (want|like|prefer)\b/i,
  /\b(if (you|that)|(when|once) you)\b[^.?]*\bi(['’]ll| can| could| will|['’]d)\b|\b(tell me|say|let me know)\b[^.?]*\bi(['’]ll| can| will)\b/i,
  /\bwait(ing|s)? (on|for) your?\b|\b(needs?|want) your (go|ok|okay|decision|answer|approval)\b/i,
  /\b(not fixed|(^|i )left (it |this |that |the [\w ]{1,30})?(open|out|unfixed|as is)|(stays?|remains?|still) (open|broken|unfixed|untested|failing|missing)|still fails?|known (limit(ation)?|issue|gap)|as an? (known )?limit(ation)?)\b/i,
  /\bnot (yet )?(been )?(built|implemented|tested|wired|covered|done|started|installed)\b|\buntested\b/i,
  /\bi (have not|haven['’]t|did not|didn['’]t|won['’]t|['’]ve not) (yet )?(\w+ly )?(test|run|ran|build|built|fix|tr(y|ied)|implement|open|creat|add|chang|touch|start|commit|push|updat|include|cover)\w*\b/i,
  /\b(next steps? (is|are|would)|follow-?up (ticket|issue|pr))\b|^(open|next) (items?|points?|questions?|steps?)\b/i,
]

/** Passive too, unless something is running: then they state a fact. */
const WAITING = [
  /\bwaiting (on|for)\b|\b(when|once) that\b[^.?]*\bi(['’]ll| can| could| will|['’]d)\b/i,
  /\b(still (running|in flight|in progress|going|building|working)|no results? yet|(will|its report will) (come|arrive|follow|report back)|when it (finishes|reports)|i(['’]ll| will) (report|tell you|let you know|come back|continue))\b/i,
]

const HABITS: ReadonlyArray<readonly [Kind, ReadonlyArray<RegExp>]> = [
  ['guess', GUESS],
  ['handback', HANDBACK],
  ['passive', PASSIVE],
]

const MAX_FINDINGS = 6

/** Text the agent quotes or shows as code is not its own claim. */
const ownWords = (message: string): string =>
  message
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/^\s*>.*$/gm, '')
    .trim()

const sentences = (text: string): ReadonlyArray<string> =>
  text
    .split(/\n+|(?<=[.!?:])\s+(?=[A-Z*"`([])/)
    .map(s => s.replace(/^[\s\-*#>\d.)|]+/, '').trim())
    .filter(s => s.length > 3)

/**
 * The sentences of a closing message that may annoy the user, the nearest to
 * the end first. Broad on purpose: the agent decides what each one needs.
 * `isWorking`: an agent or a background task runs.
 */
export const flagged = (message: string, { isWorking = false } = {}): ReadonlyArray<Finding> => {
  const own = ownWords(message)
  const lastCount = sentences(own.split(/\n\s*\n/).at(-1) ?? '').length
  const all = sentences(own)
  return all
    .map((quote, i) => {
      const isClosingQuestion = i >= all.length - lastCount && /\?\W*$/.test(quote)
      const shows = ([kind, patterns]: (typeof HABITS)[number]) =>
        patterns.some(re => re.test(quote)) || (kind === 'passive' && (isClosingQuestion || (!isWorking && WAITING.some(re => re.test(quote)))))
      return { quote, kinds: HABITS.filter(shows).map(([kind]) => kind) }
    })
    .filter(finding => finding.kinds.length > 0)
    .slice(-MAX_FINDINGS)
    .toReversed()
}

const squash = (s: string): string => s.replace(/[*`_]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether two messages say the same, whatever their markup, spacing and case. */
export const isSameText = (a: string, b: string): boolean => squash(a) === squash(b)

/** Whether a message still says a sentence, whatever its markup, spacing and case. */
export const isStillIn = (message: string, quote: string): boolean => squash(message).includes(squash(quote))
