/** Partial frequencies, amplitudes and decay constants for struck/plucked
 * strings. No note samples or mutable random generator. The first partial stays
 * at the written pitch. Stiffness stretches only the upper partials. */
export function resonantStringModes(instrument: string, midi: number, velocity: number, pizzicato: boolean, frequency: number, sampleRate: number) {
  const piano = instrument === "piano.grand"
  const harp = instrument === "strings.harp"
  const guitar = instrument.startsWith("guitar.")
  if (!piano && !harp && !guitar && !(pizzicato && instrument.startsWith("strings."))) return null
  const register = Math.max(0, Math.min(1, (midi - 32) / 60))
  const effort = Math.sqrt(Math.max(0, Math.min(1, velocity)))
  const stiffness = piano ? 0.00016 + 0.0018 * register ** 3 : harp ? 0.00012 : 0.000062
  const position = piano ? 0.123 : harp ? 0.31 : guitar ? 0.19 : 0.24
  const tilt = (piano ? 2.36 : 1.98) - effort * (piano ? 0.94 : 0.52)
  const decay = (piano ? 0.38 : harp ? 0.56 : guitar ? 1.08 : 2.65) * (1 + 2.35 * register ** 2)
  const unison = piano && midi >= 40 && midi <= 90
  const modes = []
  for (let n = 1; n <= (piano ? 6 : 5); n++) {
    const ratio = n * Math.sqrt((1 + stiffness * n * n) / (1 + stiffness))
    // Leave space for pitch control and exclude inaudible sources up front.
    if (ratio * frequency >= sampleRate * 0.42) break
    const shape = Math.sin(n * Math.PI * position) / Math.sin(Math.PI * position)
    const weight = (piano ? 0.73 : 0.8) * Math.abs(shape) / n ** tilt
    const loss = decay + (n - 1) ** 1.45 * (piano ? 0.48 : 0.8)
    const body = (piano ? 0.73 : 0.82) / (1 + (n - 1) * 0.22)
    modes.push({ ratio, weight: unison && n === 1 ? weight * 0.72 : weight, loss, body, pan: unison && n === 1 ? -0.09 : 0 })
    if (unison && n === 1) {
      // A quieter paired string produces a slow beat without a modulation LFO.
      const cents = Math.min(2.1, 950 / frequency)
      modes.push({ ratio: 2 ** (cents / 1200), weight: weight * 0.28, loss: loss * 0.87, body, pan: 0.19 })
    }
  }
  return {
    modes,
    attack: piano ? 0.008 - 0.005 * effort : 0.0035,
    bodyTime: (piano ? 0.15 : 0.085) * (1 - register * 0.45),
    noiseHz: piano ? 680 + 2500 * effort : 1350 + 1700 * effort,
    noiseLevel: (piano ? 0.09 : 0.06) * (0.38 + effort),
    noiseTime: piano ? 0.052 : 0.031,
    // A released key damps faster than a freely ringing harp string.
    release: piano ? 0.32 + 0.22 * (1 - register) : harp ? 1.45 : guitar ? 0.75 : 0.34,
  }
}
