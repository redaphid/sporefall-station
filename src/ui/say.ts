/** Put `text` in `el`, unless it says so already. The page is laid out again for
 * every write, even of the same words, and most of what is on screen is asked what
 * it has to say on every frame. Mostly it has nothing new. */
export const say = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text
}
