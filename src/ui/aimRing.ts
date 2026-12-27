// Where the mouse aims: the ring a controller's stick already has
// (renderer.setReticles), drawn at the pointer. The browser's own arrow is hidden
// in a fight, and until this came nobody with a mouse could see what they aimed at.
//
// It lies under the HUD, so the words stay readable, and takes no press. White
// between two dark lines: on a pale floor the white alone would be lost.

const SIZE = 28
const RING =
  `<svg width="${SIZE}" height="${SIZE}" viewBox="-14 -14 28 28" style="display:block">` +
  ['stroke="#0b0e16" stroke-opacity=".7" stroke-width="5"', 'stroke="#fff" stroke-width="2.2"'].map((s) => `<circle r="10" fill="none" ${s}/>`).join('') +
  '<circle r="3.2" fill="#0b0e16" fill-opacity=".7"/><circle r="1.9" fill="#fff"/></svg>'

export const createAimRing = (mount: HTMLElement): { update(at: { x: number; y: number } | undefined): void } => {
  const el = document.createElement('div')
  el.dataset.role = 'aim-ring'
  el.style.cssText = `position:absolute;left:${-SIZE / 2}px;top:${-SIZE / 2}px;pointer-events:none;z-index:65;display:none;will-change:transform`
  el.innerHTML = RING
  mount.appendChild(el)
  return {
    update(at) {
      el.style.display = at ? 'block' : 'none'
      if (at) el.style.transform = `translate(${at.x}px,${at.y}px)`
    },
  }
}
