const TOKENS =
  /\b(sk-[\w-]{16,}|[srp]k_(?:live|test)_\w{16,}|whsec_\w{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_\w{30,}|hf_\w{30,}|xox[a-z]-[\w-]{10,}|hooks\.slack\.com\/services\/[\w/]+|(?:AKIA|ASIA)\w{16}|AIza[\w-]{30,}|ya29\.[\w-]{20,}|GOCSPX-[\w-]{20,}|SK[a-f0-9]{32}|SG\.[\w-]{16,}\.[\w-]{16,}|\d{8,10}:AA[\w-]{30,}|eyJ[\w-]{20,}(\.[\w-]+)*|[A-Fa-f0-9]{32,}|[A-Za-z0-9_-]{48,})\b/g
const PEM = /-----BEGIN [^-]+-----[\s\S]*?(-----END [^-]+-----|$)/g
const NAMED = /((?:(?:key|token|secret|credential)s?["']?\s*(?:[:=]|\bis\b)|(?:passw(?:or)?d|pwd|psk|bearer|basic)["']?\s*(?:[:=]|\bis\b|\s))[\s*]*["'`]?)(?=[^\s"',]*\d)[^\s"',]{8,}/gi
/** A variable or an option named after a secret: its value may be any word, but not another variable. */
const ASSIGNED = /(\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|PASSWORD|PWD)=["']?|--[\w-]*(?:key|token|secret|password)[ =]["']?)[^\s"'`$<[-][^\s"'`$<]{5,}/g
const IN_URL = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s/@]+(?=@)/gi

/** A text without anything that looks like a secret; the rest stays as it is. */
export const redacted = (text: string): string =>
  text.replace(PEM, '[redacted]').replace(IN_URL, '$1[redacted]').replace(TOKENS, '[redacted]').replace(NAMED, '$1[redacted]').replace(ASSIGNED, '$1[redacted]')

/** The same without what the engine put into it and without wide gaps. */
export const cleaned = (text: string): string =>
  redacted(text.replace(/<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** A cleaned text on one line. */
export const flat = (text: string): string => cleaned(text).replace(/\s+/g, ' ').trim()

/** A long text without its middle. */
export const shortened = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.floor(max * 0.6))} […] ${text.slice(-Math.floor(max * 0.4))}`
