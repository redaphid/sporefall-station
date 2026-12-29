// What is printed on a key.
//
// The game goes by where a key lies, so walking is the same grip on every keyboard. But the
// letters are not the same: Madame Verdier read "Q: throw what you carry", pressed the key
// that says Q, and walked to the left with it into the spores. On hers it says A.

/** The letter on the key that says `W`, `A`, … on an English keyboard, by that letter. */
const printed = new Map<string, string>()

/** Russian keyboards say both, and their other letters are no help to anybody else. */
const isOnAKey = /^[\p{Script=Latin},.;'-]$/u

const note = (code: string, key: string): void => {
  const place = /^Key([A-Z])$/.exec(code)?.[1]
  if (place && isOnAKey.test(key)) printed.set(place, key.toLocaleUpperCase())
}

/** What to call that key. A keyboard that does not tell tells with every press; and where
 * the A turns out to say Q, the Q is sure to say A. */
export const keyName = (place: string): string => {
  const known = printed.get(place)
  if (known) return known
  for (const [elsewhere, letter] of printed) if (letter === place) return elsewhere
  return place
}

type Asked = { keyboard?: { getLayoutMap?(): Promise<Iterable<[code: string, key: string]>> } }

/** Ask the browser, where it knows, and listen to what is pressed, where it does not. */
export const readTheKeys = (): void => {
  window.addEventListener('keydown', (ev) => {
    if (!ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.isComposing) note(ev.code, ev.key)
  })
  void (navigator as Navigator & Asked).keyboard
    ?.getLayoutMap?.()
    .then((map) => {
      for (const [code, key] of map) note(code, key)
    })
    .catch(() => {}) // a page inside a page may not ask
}

/** For tests: a keyboard nobody has touched. */
export const forgetTheKeys = (): void => printed.clear()
