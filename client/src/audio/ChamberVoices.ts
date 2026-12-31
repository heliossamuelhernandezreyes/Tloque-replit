import { orchestralIdentityUnit } from "@shared/orchestral-synthesis"
import type { LinearScoreControlV2, LinearScoreTrackV2 } from "@shared/tloque-score-v2"
import { deterministicNoiseOffset, sharedDeterministicNoiseBuffer } from "./DeterministicAudioNoise"
import { midiNoteToFrequency } from "./ScoreAudioMath"
import { nativeControlValueAt } from "./NativeRecipeIndex"
import type { OrchestralSynthEvent } from "./OrchestralSynthVoice"

const tau = Math.PI * 2
const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>()

function spectrum(context: BaseAudioContext, instrument: string, midi: number, member: number) {
  // Keep the browser's per-wave band-limited tables bounded even on a
  // second deck. Players sharing a spectrum retain independent timing.
  const id = `${instrument}:${midi}:${member % 3}`
  let bank = waves.get(context)
  if (!bank) { bank = new Map(); waves.set(context, bank) }
  const existing = bank.get(id)
  if (existing) return existing
  const frequency = midiNoteToFrequency(midi)
  const bowed = instrument.startsWith("strings.")
  const low = /cello|contrabass/.test(instrument)
  const reed = /clarinet|bassoon|oboe/.test(instrument)
  const bassoon = instrument.includes("bassoon")
  const n = Math.max(2, Math.min(64, Math.floor(Math.min(9200, context.sampleRate * .4) / frequency) + 1))
  const real = new Float32Array(n), imag = new Float32Array(n)
  const shape = (hz: number, center: number, width: number) => Math.exp(-(((hz - center) / width) ** 2))
  let power = 0
  for (let i = 1; i < n; i++) {
    const hz = i * frequency
    const phase = tau * orchestralIdentityUnit(`${id}:p:${i}`)
    const grain = .8 + .4 * orchestralIdentityUnit(`${id}:g:${i}`)
    const body = bowed
      ? .7 + .55 * shape(hz, low ? 245 : 472, low ? 100 : 160) + .32 * shape(hz, 930, 256) + .69 * shape(hz, 2300, 520)
      : .88 + .38 * shape(hz, reed ? 1020 : 1770, 500)
    const strength = bowed ? i ** (low ? -1.26 : -1.2)
      : reed ? (i % 2 ? 1 : instrument.includes("clarinet") ? .21 : .63) / i ** (bassoon ? 1.77 : 1.56)
        : i === 1 ? 1 : .74 / i ** 2.05
    const amp = strength * grain * body / Math.sqrt(1 + (hz / (low ? 2500 : 3850)) ** 4)
    real[i] = Math.cos(phase) * amp; imag[i] = Math.sin(phase) * amp
    power += amp * amp
  }
  for (let i = 1; i < n; i++) {
    real[i] /= Math.sqrt(power); imag[i] /= Math.sqrt(power)
  }
  const wave = context.createPeriodicWave(real, imag, { disableNormalization: true })
  if (bank.size >= 64) bank.delete(bank.keys().next().value!)
  bank.set(id, wave)
  return wave
}

/** Independent players share the written pitch and phrase shape but not one
 * phase, onset, bow pressure, drift, vibrato rate or position on stage. */
export function chamberNote(context: BaseAudioContext, destination: AudioNode, begin: number, event: OrchestralSynthEvent,
  track: LinearScoreTrackV2, midi: number, controls: readonly LinearScoreControlV2[], level: number, players: number) {
  const instrument = track.instrument
  const strings = instrument.startsWith("strings.")
  const frequency = midiNoteToFrequency(midi)
  const id = `${track.id}:${instrument}:${midi}:${event.timeSeconds}`
  const length = Math.max(.04, event.durationSeconds)
  const release = strings ? Math.min(.88, .36 + .24 * length) : .31
  const total = length + release
  const points = Math.min(2048, Math.ceil(total * 96) + 1)
  const group = context.createGain()
  const tone = context.createBiquadFilter()
  tone.type = "lowpass"; tone.Q.value = -1.8
  const air = context.createBufferSource()
  air.buffer = sharedDeterministicNoiseBuffer(context, "chamber", 2, .32)
  air.loop = true
  const texture = context.createBiquadFilter()
  texture.type = "bandpass"; texture.frequency.value = strings ? 1890 : 2580; texture.Q.value = .72
  const noiseGain = context.createGain()
  const noise = strings ? .046 : instrument.includes("flute") ? .19 : .094
  noiseGain.gain.setValueAtTime(noise * 2.8, begin)
  noiseGain.gain.exponentialRampToValueAtTime(noise, begin + Math.min(.19, .3 * length))
  air.connect(texture); texture.connect(noiseGain); noiseGain.connect(group)
  group.connect(tone); tone.connect(destination)
  const attack = Math.min(length * .39, (event.legatoFromPrevious ? .058 : strings ? .36 : .145)
    * (event.performanceGesture?.attackTimeScale ?? 1))
  const amplitude = new Float32Array(points), color = new Float32Array(points)
  const expression = orchestralIdentityUnit(id)
  for (let i = 0; i < points; i++) {
    const t = total * i / (points - 1)
    const fraction = Math.min(1, t / length)
    const onset = Math.sin(.5 * Math.PI * Math.min(1, t / attack)) ** 1.8
    const fall = t <= length ? 1 : Math.cos(.5 * Math.PI * (t - length) / release) ** 3
    const pressure = .7 + .28 * Math.sin(Math.PI * fraction ** (.74 + .52 * expression))
      + .038 * Math.sin(tau * (.79 * t + expression)) + .021 * Math.sin(tau * 2.29 * t)
    const swell = onset * pressure * fall
    amplitude[i] = level * swell
    color[i] = Math.min(.4 * context.sampleRate, frequency * 1.8 + (strings ? 1240 : 1900)
      * (.48 + track.brightness) * (.51 + .92 * swell))
  }
  amplitude[points - 1] = 0
  group.gain.setValueCurveAtTime(amplitude, begin, total)
  tone.frequency.setValueCurveAtTime(color, begin, total)
  const nodes: AudioNode[] = [group, tone, air, texture, noiseGain]
  for (let index = 0; index < players; index++) {
    const random = (salt: string) => orchestralIdentityUnit(`${id}:${index}:${salt}`)
    const phase = random("vib")
    const rate = (strings ? 4.65 : 4.1) + random("rate") * 1.15
    const player = context.createOscillator(), trim = context.createGain(), pan = context.createStereoPanner()
    player.setPeriodicWave(spectrum(context, instrument, midi, index))
    player.frequency.value = frequency
    pan.pan.value = players > 1 ? (index / (players - 1) - .5) * 1.15 : 0
    const spread = players > 1 ? ((index * 3) % players / (players - 1) - .5) * 14 : 0
    const drift = random("drift")
    const tune = new Float32Array(points)
    for (let i = 0; i < points; i++) {
      const t = total * i / (points - 1)
      const when = event.timeSeconds + Math.min(t, length)
      const bend = 100 * nativeControlValueAt(controls, "pitchBend", when, 0)
      const vibrato = nativeControlValueAt(controls, "vibrato", when, track.vibrato)
      const depth = track.timbre === "non-vibrato" ? 0 : (strings ? 7 + 17 * vibrato : 3 + 10 * vibrato)
      const motion = Math.sin(tau * (phase + t * rate) + .41 * Math.sin(tau * .67 * t))
      const slide = event.legatoFromPrevious && event.transitionFromMidi != null && t < .028
        ? 100 * (event.transitionFromMidi - midi) * (1 - t / .028) ** 2 : 0
      tune[i] = bend + slide + spread + (strings ? 3.2 : 2.3) * Math.sin(tau * (drift + t * .64))
        + depth * Math.min(1, t / .44) * motion - (strings ? 9 : 13) * Math.exp(-24 * t)
    }
    player.detune.setValueCurveAtTime(tune, begin, total)
    const delay = strings ? Math.min(.041, length * .06) * random("delay") : 0
    trim.gain.setValueAtTime(0, begin + delay)
    trim.gain.linearRampToValueAtTime(1 / Math.sqrt(players), begin + delay + .017)
    player.connect(trim); trim.connect(pan); pan.connect(group)
    player.start(begin + delay); player.stop(begin + total)
    nodes.push(player, trim, pan)
  }
  if (!("startRendering" in context)) {
    air.addEventListener("ended", () => { for (const node of nodes) node.disconnect() }, { once: true })
  }
  air.start(begin, deterministicNoiseOffset(id, air.buffer.duration))
  air.stop(begin + total + .01)
}
