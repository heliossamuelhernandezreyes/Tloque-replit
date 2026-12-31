import { midiNoteToFrequency } from "./ScoreAudioMath"

/** A note is a sum of decaying modes, generated as needed on this device.
 * Keep only recent hammer/pluck responses in memory. No whole score buffers,
 * stored samples, FFT library, download or disk cache. */
export const READING_KEY_CACHE_LIMIT = 16
const keys = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>()
const TAU = Math.PI * 2

/** y(t) = A exp(-loss t) sin(2π f t + phase). The second-order recurrence
 * avoids trigonometry in the inner loop. Discard inaudible partial tails. */
function addMode(out: Float32Array, rate: number, hz: number, weight: number, loss: number, phase: number) {
  if (hz > .42 * rate || Math.abs(weight) < .00008) return
  const w = TAU * hz / rate, r = Math.exp(-loss / rate)
  const a = 2 * Math.cos(w) * r, b = r * r
  let first = weight * Math.sin(phase - w) / r
  let second = weight * Math.sin(phase)
  const stop = Math.min(out.length, Math.ceil(rate * Math.log(Math.abs(weight) / .000004) / loss))
  for (let i = 0; i < stop; i++) {
    out[i] += second
    const next = a * second - b * first
    first = second; second = next
  }
}

export function readingKeyResponse(context: BaseAudioContext, instrument: string, midi: number) {
  let cache = keys.get(context)
  if (!cache) { cache = new Map(); keys.set(context, cache) }
  const key = `${instrument}:${midi}`
  const existing = cache.get(key)
  if (existing) {
    cache.delete(key); cache.set(key, existing)
    return existing
  }
  const piano = instrument === "piano.grand", harp = instrument === "strings.harp"
  const f0 = midiNoteToFrequency(midi)
  const register = Math.max(0, Math.min(1, (midi - 34) / 54))
  const rate = Math.min(24_000, context.sampleRate)
  const seconds = piano ? 6 - register * 2 : 4
  const buffer = context.createBuffer(1, Math.ceil(seconds * rate), rate)
  const out = buffer.getChannelData(0)
  let seed = (midi + (piano ? 71 : 17)) * 1717
  const random = () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return (seed >>> 0) / 4294967296
  }
  const stiffness = piano ? .000105 + .00061 * register ** 3 : harp ? .000075 : .00004
  const point = (piano ? .116 : harp ? .3 : .204) + (random() - .5) * .018
  const fundamentalLoss = (piano ? .32 : harp ? .63 : 1.43) * (1 + 1.18 * register ** 2)
  const unison = piano && midi > 36
  const split = Math.min(.52, f0 * .00110) * (.8 + .3 * random())
  let energy = 0
  for (let n = 1; n <= 42; n++) {
    const hz = f0 * n * Math.sqrt((1 + stiffness * n * n) / (1 + stiffness))
    if (hz > .41 * rate) break
    const node = Math.sin(n * Math.PI * point) / Math.sin(Math.PI * point)
    // The bridge suppresses the lowest fundamental and colours the midrange.
    const bridge = .48 + .52 * hz * hz / (hz * hz + 155 ** 2)
    const body = (.84 + .32 * random()) * (1 + .32 * Math.exp(-(((hz - 512) / 126) ** 2)))
    const felt = 1 / Math.sqrt(1 + (hz / (piano ? 1880 : 3300)) ** 4)
    const weight = node * bridge * body * felt / n ** (piano ? 1.47 + .62 * register : harp ? 1.42 : 1.64)
    const loss = fundamentalLoss + .117 * (n - 1) ** 1.23 + .43 * (hz / 1200) ** 1.4
    const phase = TAU * random()
    // Initial transverse vibration fades into a slower, slightly split pair of
    // strings. Their beats vary with key and harmonic, not a global chorus.
    const tail = (piano ? .82 : .84) / (1 + .11 * (n - 1))
    const contact = piano ? 1 + Math.min(1.6, .15 * (n - 1) ** 1.45) : harp ? 1.4 : 1
    addMode(out, rate, hz, weight * (1 - tail) * contact, loss + 8 + .9 * n, phase)
    addMode(out, rate, hz, weight * tail * (unison ? .55 : 1), loss, phase)
    if (unison) {
      addMode(out, rate, hz + split * n * 1.05, weight * tail * .25, loss * 1.12, phase + .31)
      addMode(out, rate, hz - split * n * .76, weight * tail * .2, loss * .89, phase - .28)
    }
    // Overtones radiated during hammer contact decay much faster than
    // the speaking length. Vary their colour with the key's strike point.
    if (piano && n > 2) {
      const knock = (.035 + .088 * register) * Math.sin(n * Math.PI * point) / Math.sqrt(n)
      addMode(out, rate, hz, knock, 13 + hz / 370, phase + .12)
    }
    energy += weight ** 2
  }
  const scale = .84 / Math.sqrt(Math.max(.01, energy))
  // Short non-pitched soundboard response, plus the felt/string contact.
  for (let i = 0; i < 14; i++) {
    const hz = 82 + random() ** 2 * 740
    addMode(out, rate, hz, (piano ? .07 : .019) / scale, 13 + random() * 25, TAU * random())
  }
  let smooth = 0, transient = piano ? .52 : .084
  const decay = Math.exp(-1 / (rate * .018))
  for (let i = 0; i < out.length; i++) {
    if (i < rate * .1) {
      smooth += .23 * (random() * 2 - 1 - smooth)
      transient *= decay
    }
    const early = Math.min(1, i / (rate * (piano ? .005 : .003)))
    const damper = Math.min(1, (out.length - i - 1) / (.3 * rate))
    out[i] = (out[i] * scale + (i < rate * .1 ? transient * smooth : 0)) * early * damper
  }
  if (cache.size >= READING_KEY_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(key, buffer)
  return buffer
}
