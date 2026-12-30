// What a phone reads when it is pointed at the glass: the words in the picture code of a
// lobby (ui/squareCode.ts), out of a photograph of the whole page. It knows nothing of how
// they were put there, and it mends nothing: one wrong square and the words are wrong.

/** `box`: where on the page to look, in CSS pixels. Undefined when there is no code there. */
export const readSquare = async (page, box) => {
  const photo = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ({ photo, box }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${photo}`
      await image.decode()
      const ground = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d')
      ground.drawImage(image, 0, 0)
      const scale = image.width / innerWidth
      const dark = (x, y) => ground.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data[0] < 128
      for (const n of [21, 25, 29, 33, 37]) {
        const step = box.width / (n + 8)
        const at = (x, y) => dark(box.x + (x + 4.5) * step, box.y + (y + 4.5) * step)
        // Right through a corner, and one square further: dark, light, three dark, light, dark.
        const corner = (x0, y0) => [1, 0, 1, 1, 1, 0, 1].every((d, i) => at(x0 + i, y0 + 3) === !!d && at(x0 + 3, y0 + i) === !!d)
        if (!corner(0, 0) || !corner(n - 7, 0) || !corner(0, n - 7)) continue
        const mask = ((at(4, 8) ? 1 : 0) | (at(3, 8) ? 2 : 0) | (at(2, 8) ? 4 : 0)) ^ 5
        const turned = [(x, y) => (x + y) % 2, (_x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2, (x, y) => (x * y) % 2 + (x * y) % 3, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2][mask]
        const furniture = (x, y) => x === 6 || y === 6 || (x < 9 && (y < 9 || y > n - 9)) || (x > n - 9 && y < 9) || (n > 21 && Math.max(Math.abs(x - n + 7), Math.abs(y - n + 7)) < 3)
        const bits = []
        let up = true
        for (let right = n - 1; right > 0; right -= 2, up = !up) {
          if (right === 6) right--
          for (let i = 0; i < n; i++) {
            const y = up ? n - 1 - i : i
            for (const x of [right, right - 1]) if (!furniture(x, y)) bits.push(at(x, y) !== (turned(x, y) === 0) ? 1 : 0)
          }
        }
        const number = (from, width) => parseInt(bits.slice(from, from + width).join(''), 2)
        if (number(0, 4) !== 4) return `not plain bytes: ${number(0, 4)}`
        return new TextDecoder().decode(Uint8Array.from({ length: number(4, 8) }, (_, i) => number(12 + 8 * i, 8)))
      }
    },
    { photo, box },
  )
}
