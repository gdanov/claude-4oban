import { describe, expect, test } from 'claude-code/testing'

import { flagged, isSameText, isStillIn, type Kind } from '../hooks/detect'

const missedBy = (kind: Kind, sentences: ReadonlyArray<string>) =>
  sentences.filter(s => !flagged(`${s}\n\nThe build passes.`).some(f => f.kinds.includes(kind)))
const quotes = (message: string) => flagged(message).map(f => f.quote)

describe('a guess', () => {
  test('hedges and recalled facts are flagged', () => {
    const sentences = [
      'The map is probably mirrored.',
      'The likely cause is a missing comma.',
      'My guess is a wrong time zone.',
      'A tide lasts six hours, from memory.',
      'I filled in the tide times from general knowledge.',
      'I assume the printer is out of paper.',
      'The doorbell should work again.',
      "I can't confirm the tide times offline.",
    ]

    expect(missedBy('guess', sentences)).toEqual([])
  })

  test('admitted skipped checks are flagged', () => {
    const sentences = [
      'I have not checked the winter timetable.',
      "I haven't verified the Sunday route.",
      "I didn't confirm that the gate opens.",
      'I did not trace where the extra stop was added.',
      "The west stop is missing, but I haven't looked at the others.",
      "I haven't read the ferry operator's notes.",
      'I have not actually tested the large print.',
      "Haven't checked the two island stops.",
      'The fare is not verified against the price list.',
      'The night bus was not checked at all.',
      'The ferry times have not been confirmed for May.',
    ]

    expect(missedBy('guess', sentences)).toEqual([])
  })
})

describe('work handed back', () => {
  test('requests to do something are flagged', () => {
    const sentences = [
      'Run `make timetable` in the project folder.',
      'To print the posters, run:',
      'Please check the poster on paper.',
      'Open the map and look at the last stop.',
      'Paste the table here.',
      'Open https://example.com/stops and pick the last one.',
      'Add `MAP_KEY` to the settings.',
      'Please review the poster.',
      'Restart the printer to load the new font.',
      'You need to confirm the new fare.',
      'You can test it with a paper ticket.',
      'Let me know whether the colours differ.',
      'Once you decide on a colour, I draw the map.',
      'One decision is still open: the colour.',
    ]

    expect(missedBy('handback', sentences)).toEqual([])
  })
})

describe('passiveness', () => {
  test('permission questions and offers are flagged', () => {
    const sentences = [
      'Should I print the posters now?',
      'Want me to add the ferry stops as well?',
      'Do you want a larger print?',
      'I can add a legend if you want.',
      'If you prefer the old colours, I can switch back.',
      'If you send a photo of the stop, I can match the colours.',
      'Tell me a date and I will add the holiday plan.',
    ]

    expect(missedBy('passive', sentences)).toEqual([])
  })

  test('waiting, unfinished and untested work are flagged', () => {
    const sentences = [
      'The print job is still running.',
      'I am waiting for the second map.',
      'I will report back once the last page is printed.',
      'The second typo is not fixed.',
      'I left the old logo as is.',
      'Left out: the ferry, the tram and the night bus.',
      'The night route is not tested.',
      "I haven't added the school holidays.",
      'The small print is a known limitation.',
      'The next step is the tram map.',
    ]

    expect(missedBy('passive', sentences)).toEqual([])
  })

  test('any question in the last paragraph is flagged, one further up is not', () => {
    expect(flagged('Why was it late? The bridge was up.\n\nThe bridge is down. Blue or green?')).toEqual([
      { quote: 'Blue or green?', kinds: ['passive'] },
    ])
    expect(quotes('The bridge is down.\n\nPrint it?')).toEqual(['Print it?'])
  })
})

describe('what is not flagged', () => {
  test('a plain report', () => {
    expect(flagged('One stop was in the list twice, so the map showed two. I removed the second and drew the map again: 41 stops, no errors.')).toEqual([])
    expect(flagged('')).toEqual([])
  })

  test('code blocks and quotes', () => {
    const message = [
      'Done.',
      '```\nShould I run this? probably\n```',
      '> I have not checked the fares.',
    ].join('\n\n')

    expect(flagged(message)).toEqual([])
  })
})

describe('what the agent gets', () => {
  test('a sentence comes once, with every habit it shows', () => {
    expect(flagged('It is probably the font, should I change it?')).toEqual([
      { quote: 'It is probably the font, should I change it?', kinds: ['guess', 'passive'] },
    ])
  })

  test('at most six sentences, the nearest to the end first', () => {
    const message = Array.from({ length: 8 }, (_, i) => `It is probably part ${i + 1}.`).join('\n')

    expect(quotes(message)).toEqual([8, 7, 6, 5, 4, 3].map(n => `It is probably part ${n}.`))
  })
})

describe('a sentence in a later message', () => {
  test('is found whatever its markup, spacing and case', () => {
    expect(isStillIn('**The** print job is\nstill `running`.', 'the print job is still running.')).toBe(true)
    expect(isStillIn('The print job finished.', 'The print job is still running.')).toBe(false)
  })

  test('a message is the same whatever its markup, spacing and case', () => {
    expect(isSameText('**Done.** All `41` stops', 'done.\nall 41 stops ')).toBe(true)
    expect(isSameText('Done.', 'Done. One more thing.')).toBe(false)
  })
})
