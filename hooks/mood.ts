export type Mood = 'angry' | 'confused' | 'calm'

const CURSE = /\b(f+u+c+k\w*|wtf+|ffs|bullshit|shit\w*|crap|damn\w*|idiot\w*|moron\w*|stupid|useless|ridiculous|unacceptable|nonsense|garbage(?! collect))\b/i
const AGAIN = /\b(i(['’]ve| have)? (already )?(told|asked|said( to)?) you|how many times|a million times|every (single )?time i|once again)\b/i
const SHOUT = /!!|\?!|!\?|\b[A-Z]{4,} [A-Z]{2,} [A-Z]{2,}\b/

const CONFUSED = /\b(don['’]?t (understand|get (it|the|this|that))|confus(ed|ing)|makes? no sense|what (does (this|that|it)|do (these|those)) mean|what(['’]?s| is| are) (this|that|these|those)|wtf (is|are|does)|huh)\b|\?\?+/i
/** The agent's own words pasted back with a question behind them. */
const QUOTED_BACK = /["“'`][^"”`]{3,160}["”'`]\s*(\?|wtf|what|huh|how)/i

/** A curse in a paste or a long brief says little about the mood of its author. */
const OWN_LIMIT = 900

/**
 * Reads the mood of a prompt a person typed. Confusion wins over anger: an angry
 * "what is X" needs an explanation first.
 */
export const moodOf = (prompt: string): Mood => {
  const text = prompt.replace(/```[\s\S]*?(```|$)/g, ' ').trim()
  const isShort = text.length <= OWN_LIMIT
  return !isShort || text.startsWith('/') ? 'calm' : CONFUSED.test(text) || QUOTED_BACK.test(text) ? 'confused' : CURSE.test(text) || AGAIN.test(text) || SHOUT.test(text) ? 'angry' : 'calm'
}
