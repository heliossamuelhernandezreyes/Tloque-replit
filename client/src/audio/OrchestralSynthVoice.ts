import { resonantStringModes } from "@shared/resonant-strings"
import type { LinearScoreControlV2, LinearScoreTrackV2 } from "@shared/tloque-score-v2"
import type { IntelligentPerformanceGesture } from "@shared/intelligent-performance"
import type { OrchestraConductorGesture } from "@shared/orchestra-conductor"
import { ORCHESTRAL_SYNTH_MAX_SOURCES, orchestralIdentityUnit, orchestralSpectrum, orchestralTimbreFor } from "@shared/orchestral-synthesis"
import { articulationDurationFactor, articulationVelocityFactor, midiNoteToFrequency, scoreVelocityGain } from "./ScoreAudioMath"
import { deterministicNoiseOffset, sharedDeterministicNoiseBuffer } from "./DeterministicAudioNoise"
import { applyIntelligentPerformanceGestureToExpression, orchestralExpressionCurve, orchestralNoteExpression } from "./OrchestralExpression"
import { nativeControlValueAt } from "./NativeRecipeIndex"
import { applyIntelligentPerformanceGestureToDynamics, applyOrchestraConductorToDynamics, orchestralContinuousDynamics, orchestralDynamicCutoffCurve } from "./OrchestralDynamics"
import { isBowedOrchestralString, scheduleOrchestralStringPhrase } from "./OrchestralStringVoice"
import { orchestraSectionMemberDelay, orchestraSectionMemberOffset } from "./OrchestraConductor"

export interface OrchestralSynthEvent {
  timeSeconds: number
  durationSeconds: number
  notes: readonly number[]
  velocity: number
  articulation?: string
  timbre?: string
  durationIsPerformed?: boolean
  legatoFromPrevious?: boolean
  transitionFromMidi?: number
  performanceGesture?: IntelligentPerformanceGesture
  conductorGesture?: OrchestraConductorGesture
}

const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>()
const reservations = new WeakMap<BaseAudioContext, { start: number; end: number; cost: number }[]>()

/** Bounded source admission in audio time, including release tails and future notes.
 * Offline plans are chronological. Realtime recovery can arrive after a later
 * look-ahead task: retain all not-yet-ended reservations against the live clock. */
export function reserveOrchestralSynthSources(context: BaseAudioContext, start: number, end: number, cost: number) {
  if (cost > ORCHESTRAL_SYNTH_MAX_SOURCES || cost <= 0) return false
  const offline = typeof (context as OfflineAudioContext).startRendering === "function"
  const discardBefore = offline ? start : context.currentTime
  const previous = (reservations.get(context) ?? []).filter(item => item.end > discardBefore)
  const points = previous.filter(item => item.end > start && item.start < end)
    .flatMap(item => [{ time: Math.max(start, item.start), delta: item.cost }, { time: item.end, delta: -item.cost }])
    .filter(point => point.time < end).sort((a, b) => a.time - b.time || a.delta - b.delta)
  let active = cost
  for (const point of points) { active += point.delta; if (active > ORCHESTRAL_SYNTH_MAX_SOURCES) return false }
  previous.push({ start, end, cost }); reservations.set(context, previous)
  return true
}

function waveFor(context: BaseAudioContext, instrument: string, midi: number, brightness: number) {
  let cache = waves.get(context)
  if (!cache) { cache = new Map(); waves.set(context, cache) }
  const colour = Math.round(brightness * 15) / 15
  const key = `${instrument}:${midi}:${colour}`
  let wave = cache.get(key)
  if (!wave) {
    const imaginary = orchestralSpectrum(orchestralTimbreFor(instrument, midi), midiNoteToFrequency(midi), colour, context.sampleRate)
    wave = context.createPeriodicWave(new Float32Array(imaginary.length), imaginary, { disableNormalization: true })
    if (cache.size >= 128) cache.delete(cache.keys().next().value!)
    cache.set(key, wave)
  }
  return wave
}

/** Shared Web Audio instrument voice for explicit orchestral synthesis and native
 * recovery. Family spectra, modal decays, delayed vibrato, bow/breath transients,
 * section decorrelation and the native concert stage are identical in WAV/live. */
export function scheduleOrchestralSynthVoice(context: BaseAudioContext, destination: AudioNode, startAt: number, event: OrchestralSynthEvent, track: LinearScoreTrackV2, level = 1, controls: readonly LinearScoreControlV2[] = []) {
  if (!(level > 0) || !(event.velocity > 0) || !Number.isFinite(level + event.velocity)) return 0
  const articulation = event.articulation ?? "normal"
  if (isBowedOrchestralString(track.instrument) && !["pizzicato", "harmonic"].includes(articulation)) {
    let accepted = 0
    for (const midi of event.notes) accepted += scheduleOrchestralStringPhrase(
      context,
      destination,
      startAt,
      [{ ...event, notes: [midi] }],
      track,
      level,
      controls,
      (start, end, cost) => reserveOrchestralSynthSources(context, start, end, cost),
    )
    return accepted
  }
  const duration = Math.max(0.025, event.durationSeconds * (event.durationIsPerformed ? 1 : articulationDurationFactor(articulation)))
  const begins = Math.max(context.currentTime, startAt + event.timeSeconds)
  let scheduled = 0
  for (const midi of event.notes) {
    const profile = orchestralTimbreFor(track.instrument, midi)
    const frequency = track.instrument === "percussion.orchestral-kit" ? (midi === 36 ? 58 : midi < 42 ? 180 : 520) : midiNoteToFrequency(midi) * (articulation === "harmonic" ? 2 : 1)
    const resonator = resonantStringModes(track.instrument, midi, event.velocity, articulation === "pizzicato", frequency, context.sampleRate)
    if (resonator && !resonator.modes.length) continue
    const plucked = profile.decay > 0 || articulation === "pizzicato"
    const connectedLegato = !plucked && event.legatoFromPrevious === true && event.transitionFromMidi !== undefined
    const gesture = event.performanceGesture
    const conductor = event.conductorGesture
    const attack = Math.min(duration * 0.25, Math.max(0.002,
      (resonator?.attack ?? (connectedLegato ? Math.min(0.014, profile.attack * 0.18) : articulation === "legato" ? profile.attack * 0.45 : Math.min(track.attack, profile.attack)))
      * (gesture?.attackTimeScale ?? 1) * (conductor?.attackCohesionScale ?? 1)))
    const release = Math.min(2.5, Math.max(0.025,
      (resonator?.release ?? Math.max(profile.release, Math.min(track.release, plucked ? 1.8 : 0.65)))
      * (gesture?.releaseTimeScale ?? 1) * (conductor?.releaseCohesionScale ?? 1)))
    const end = begins + duration + release
    const identity = `${track.id}:${track.instrument}:${event.timeSeconds}:${midi}`
    const expression = applyIntelligentPerformanceGestureToExpression(
      orchestralNoteExpression(track.instrument, articulation, duration, 1, false, identity),
      gesture,
    )
    const dynamics = applyOrchestraConductorToDynamics(
      applyIntelligentPerformanceGestureToDynamics(
        orchestralContinuousDynamics(track, controls, event.timeSeconds, duration, event.velocity, articulation),
        gesture,
      ),
      conductor,
    )
    const ratios = resonator?.modes.map(mode => mode.ratio) ?? profile.modalRatios?.filter(ratio => frequency * ratio < context.sampleRate * 0.44)
    const sourceCount = ratios?.length ?? profile.ensemble
    if (!reserveOrchestralSynthSources(context, begins, end + 0.025, sourceCount + (profile.noise > 0 ? 1 : 0))) continue
    const nodes: AudioNode[] = []
    const amplitude = Math.max(0, Math.min(0.3, scoreVelocityGain(event.velocity) * articulationVelocityFactor(articulation) * 0.3))
      * Math.max(0, Math.min(1, level)) * (conductor?.balanceScale ?? 1) / Math.sqrt(Math.max(1, event.notes.length / 3))
    const envelope = context.createGain()
    envelope.gain.setValueAtTime(0, begins)
    envelope.gain.linearRampToValueAtTime(amplitude, begins + attack)
    const decay = plucked ? (profile.decay || 3.5) : 0
    // Modal instruments carry their own two-stage decay, independent of note length.
    const sustain = resonator ? amplitude : decay
      ? Math.max(0.001, amplitude * Math.exp(-duration * decay))
      : amplitude * Math.max(0.62, Math.min(0.98, 0.88 * (gesture?.releaseEffort ?? 1)))
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, sustain), begins + duration)
    envelope.gain.exponentialRampToValueAtTime(0.00001, end)
    envelope.gain.linearRampToValueAtTime(0, end + 0.005)
    const phrasing = context.createGain()
    if (expression.swell || expression.interpretation || articulation === "tremolo") {
      const curve = orchestralExpressionCurve(expression, duration, "gain")
      if (articulation === "tremolo") for (let i = 0; i < curve.length; i++) curve[i] *= 0.65 + 0.35 * Math.cos(2 * Math.PI * 7 * duration * i / (curve.length - 1))
      phrasing.gain.setValueCurveAtTime(curve, begins, duration)
    }
    const tone = context.createBiquadFilter(); tone.type = "lowpass"; tone.Q.value = 0.35
    if (dynamics.sustained) tone.frequency.setValueCurveAtTime(orchestralDynamicCutoffCurve(dynamics, context.sampleRate, "synth"), begins, duration)
    else {
      const baseHz = Math.min(context.sampleRate * 0.44, 1700 + track.brightness * 11500)
      tone.frequency.setValueAtTime(baseHz * (0.5 + event.velocity * 0.5), begins)
      tone.frequency.exponentialRampToValueAtTime(Math.max(250, baseHz * (plucked ? 0.35 : 0.82)), begins + duration)
    }
    envelope.connect(phrasing); phrasing.connect(tone); tone.connect(destination)
    nodes.push(envelope, phrasing, tone)
    let remaining = sourceCount + (profile.noise > 0 ? 1 : 0)
    // Offline rendering runs ahead of the JS event queue. Disconnecting a short
    // hammer transient from an ended callback can change summation mid-render.
    const offline = typeof (context as OfflineAudioContext).startRendering === "function"
    const cleanup = (source: AudioScheduledSourceNode) => {
      if (offline) return
      source.addEventListener("ended", () => {
        source.disconnect()
        if (--remaining === 0) for (const node of nodes) node.disconnect()
      }, { once: true })
    }
    for (let member = 0; member < sourceCount; member++) {
      const oscillator = context.createOscillator()
      const memberGain = context.createGain()
      if (ratios) {
        oscillator.type = "sine"
        oscillator.frequency.value = frequency * ratios[member]
        const curve = orchestralExpressionCurve({ ...expression, vibratoCents: 0 }, duration, "detune")
        for (let i = 0; i < curve.length; i++) curve[i] = nativeControlValueAt(controls, "pitchBend", event.timeSeconds + duration * i / (curve.length - 1), 0) * 100
        oscillator.detune.setValueCurveAtTime(curve, begins, duration)
        if (resonator) {
          const { weight, loss, body } = resonator.modes[member]
          const elapsed = Math.min(resonator.bodyTime, duration + release)
          const first = Math.max(1e-8, weight * body * Math.exp(-loss * elapsed))
          memberGain.gain.setValueAtTime(Math.max(1e-8, weight), begins)
          memberGain.gain.exponentialRampToValueAtTime(first, begins + elapsed)
          if (elapsed < duration + release) {
            memberGain.gain.exponentialRampToValueAtTime(Math.max(1e-8, weight * body * Math.exp(-loss * (duration + release))), end)
          }
        } else {
          const weight = 1 / (member + 1) ** 1.65
          memberGain.gain.setValueAtTime(weight * 0.62, begins)
          memberGain.gain.exponentialRampToValueAtTime(0.00001, begins + Math.max(0.03, (duration + release) / (1 + member * 0.65)))
        }
      } else {
        const waveBrightness = Math.max(track.brightness, ...dynamics.brightness)
        oscillator.setPeriodicWave(waveFor(context, track.instrument, midi, waveBrightness))
        if (connectedLegato) {
          const from = midiNoteToFrequency(event.transitionFromMidi!) * (articulation === "harmonic" ? 2 : 1)
          const transitionSeconds = Math.min(duration * 0.18, gesture?.transitionSeconds
            ? Math.max(0.012, gesture.transitionSeconds)
            : Math.max(0.018, 0.026 + Math.abs(midi - event.transitionFromMidi!) * 0.0018))
          oscillator.frequency.setValueAtTime(from, begins)
          oscillator.frequency.exponentialRampToValueAtTime(frequency, begins + transitionSeconds)
        } else oscillator.frequency.value = frequency
        const authoredSpread = sourceCount > 1 ? 4.5 : 0
        const conductedSpread = conductor?.sectionSpreadCents ?? 0
        const detune = orchestraSectionMemberOffset(member, sourceCount, authoredSpread + conductedSpread, frequency)
        const curve = orchestralExpressionCurve({ ...expression, identity: `${identity}:${member}`, vibratoHz: expression.vibratoHz + member * 0.13 }, duration, "detune")
        for (let i = 0; i < curve.length; i++) {
          const time = event.timeSeconds + duration * i / (curve.length - 1)
          const vibrato = (event.timbre ?? track.timbre) === "non-vibrato" ? 0 : nativeControlValueAt(controls, "vibrato", time, track.vibrato)
          curve[i] = curve[i] * vibrato + detune + nativeControlValueAt(controls, "pitchBend", time, 0) * 100
        }
        oscillator.detune.setValueCurveAtTime(curve, begins, duration)
        // Power normalization keeps a decorrelated section from becoming much
        // quieter than the solo while retaining bounded oscillator amplitudes.
        memberGain.gain.value = 1 / Math.sqrt(sourceCount)
      }
      oscillator.connect(memberGain)
      const spread = resonator?.modes[member].pan ?? (!ratios ? (member - (sourceCount - 1) / 2) * 0.16 : 0)
      if (spread && typeof context.createStereoPanner === "function") {
        const pan = context.createStereoPanner(); pan.pan.value = spread
        memberGain.connect(pan); pan.connect(envelope); nodes.push(pan)
      } else memberGain.connect(envelope)
      nodes.push(memberGain); cleanup(oscillator)
      const memberDelay = ratios ? 0 : orchestraSectionMemberDelay(member, sourceCount, conductor?.sectionSpreadSeconds ?? 0)
      oscillator.start(Math.max(context.currentTime, begins + memberDelay)); oscillator.stop(end + 0.005)
    }
    if (profile.noise > 0) {
      const noise = context.createBufferSource()
      const buffer = sharedDeterministicNoiseBuffer(context, "orchestral-excitation", 2, 0.35)
      noise.buffer = buffer; noise.loop = true
      const filter = context.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = Math.min(context.sampleRate * 0.4, resonator?.noiseHz ?? profile.formantHz * 1.4); filter.Q.value = 0.65
      const noiseGain = context.createGain()
      const excitation = (connectedLegato ? 0.28 : 1) * (gesture?.onsetEffort ?? 1)
      noiseGain.gain.setValueAtTime((resonator?.noiseLevel ?? profile.noise) * excitation * (0.8 + 0.2 * orchestralIdentityUnit(identity)), begins)
      noiseGain.gain.exponentialRampToValueAtTime(Math.max(0.00001, profile.noise * (plucked ? 0.005 : 0.18)), begins + Math.min(duration, resonator?.noiseTime ?? 0.22))
      noise.connect(filter); filter.connect(noiseGain); noiseGain.connect(envelope)
      nodes.push(filter, noiseGain); cleanup(noise)
      noise.start(begins, deterministicNoiseOffset(identity, buffer.duration)); noise.stop(resonator ? Math.min(end, begins + resonator.noiseTime + 0.01) : end)
    }
    scheduled++
  }
  return scheduled
}
