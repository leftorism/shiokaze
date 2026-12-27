// Shared by foliage, paper strips, petals, cape and near-field sound.
export function seaBreeze(t: number) {
  const gust = .58 + .27 * Math.sin(t * .83) + .14 * Math.sin(t * 1.63 + .7)
  const angle = .49 + .38 * Math.sin(t * .32)
  return { gust, x: gust * Math.cos(angle), z: gust * Math.sin(angle),
    travel: .58 * t - .27 / .83 * Math.cos(t * .83) - .14 / 1.63 * Math.cos(t * 1.63 + .7) }
}
