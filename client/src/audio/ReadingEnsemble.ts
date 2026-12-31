import type { LinearScoreControlV2, LinearScoreTrackV2 } from "@shared/tloque-score-v2"
import { chamberNote } from "./ChamberVoices"
import { articulationVelocityFactor, midiNoteToFrequency, scoreVelocityGain } from "./ScoreAudioMath"
import { nativeControlValueAt } from "./NativeRecipeIndex"
import { reserveOrchestralSynthSources, scheduleOrchestralSynthVoice, type OrchestralSynthEvent } from "./OrchestralSynthVoice"
import { readingKeyResponse } from "./ReadingPiano"

type Track = LinearScoreTrackV2
type Controls = readonly LinearScoreControlV2[]

function releaseNodes(context: BaseAudioContext, source: AudioScheduledSourceNode, nodes: AudioNode[]) {
  if ("startRendering" in context) return
  source.addEventListener("ended", () => {
    source.disconnect()
    for (const node of nodes) node.disconnect()
  }, { once: true })
}

function bend(event: OrchestralSynthEvent, controls: Controls, t: number) {
  return nativeControlValueAt(controls, "pitchBend", event.timeSeconds + t, 0) * 100
}

function playKey(context: BaseAudioContext, destination: AudioNode, at: number, event: OrchestralSynthEvent,
  track: Track, midi: number, controls: Controls, gain: number) {
  const piano = track.instrument === "piano.grand"
  const source = context.createBufferSource()
  const duration = event.durationSeconds
  source.buffer = readingKeyResponse(context, track.instrument, midi)
  const end = Math.min(duration + (piano ? 1.8 : 1.08), source.buffer.duration)
  const tone = context.createBiquadFilter()
  tone.type = "lowpass"; tone.Q.value = -.9
  const startHz = Math.min(context.sampleRate * .42, (piano ? 1370 : 2480) + event.velocity * 5400 + track.brightness * 1150 + midiNoteToFrequency(midi))
  tone.frequency.setValueAtTime(startHz, at)
  tone.frequency.exponentialRampToValueAtTime(startHz * (piano ? .50 : .64), at + .22)
  const envelope = context.createGain()
  envelope.gain.setValueAtTime(gain, at)
  if (end > duration) {
    envelope.gain.setValueAtTime(gain, at + duration)
    envelope.gain.exponentialRampToValueAtTime(gain * .001, at + end)
  }
  source.detune.setValueCurveAtTime(Float32Array.from({ length: 33 }, (_, i) =>
    bend(event, controls, duration * i / 32) + 1.1 * Math.exp(-i * duration / 1.6)), at, duration)
  source.connect(tone); tone.connect(envelope); envelope.connect(destination)
  releaseNodes(context, source, [tone, envelope])
  source.start(at); source.stop(at + end)
}

/** A single path for the reader and its offline reference. All note times
 * already include the conductor's decisions and the score's articulation. */
export function scheduleReadingVoice(context: BaseAudioContext, destination: AudioNode, startAt: number,
  event: OrchestralSynthEvent, track: Track, controls: Controls) {
  if (!(event.velocity > 0) || !(event.durationSeconds > 0)) return 0
  const key = /^(piano\.grand|strings\.harp|guitar\.)/.test(track.instrument)
  const bowed = track.instrument.startsWith("strings.") && !key && !["pizzicato", "harmonic"].includes(event.articulation ?? "")
  const wind = track.instrument.startsWith("woodwinds.")
  if (!key && !bowed && !wind) return scheduleOrchestralSynthVoice(context, destination, startAt, event, track, 1, controls)
  const t = Math.max(context.currentTime, startAt + event.timeSeconds)
  const level = scoreVelocityGain(event.velocity) * articulationVelocityFactor(event.articulation ?? "normal")
    * (event.conductorGesture?.balanceScale ?? 1) / Math.sqrt(Math.max(1, event.notes.length / 2))
  let accepted = 0
  for (const midi of event.notes) {
    const players = bowed ? 5 : 1
    const sources = key ? 1 : players + 1
    if (!reserveOrchestralSynthSources(context, t, t + event.durationSeconds + (key ? 1.9 : .91), sources)) continue
    if (!key) {
      chamberNote(context, destination, t, event, track, midi, controls, level * (bowed ? .27 : .41), players)
      accepted++
      continue
    }
    playKey(context, destination, t, event, track, midi, controls, .49 * level * (1 - Math.max(0, midi - 60) * .009))
    accepted++
  }
  return accepted
}
