import type { LinearScoreTrackV2 } from "@shared/tloque-score-v2"
import { createAcousticStage, type AcousticStage } from "./ScoreAcousticStage"
import { SAMPLED_MIX_MASTER_PROFILE, createSampledMixMaster, type SampledMixMasterChain } from "./ScoreMixMaster"
import { orchestralStageIntentForTrack } from "./OrchestralInterpreter"

export interface NativeRenderTrackControl {
  trackId: string
  timeSeconds: number
  rampSeconds: number
  gain: number | null
  brightness: number | null
}

export interface NativeRenderGraph {
  readonly mix: SampledMixMasterChain
  readonly stage: AcousticStage
  readonly trackGain: ReadonlyMap<string, GainNode>
  readonly trackTone: ReadonlyMap<string, BiquadFilterNode>
  readonly output: GainNode
  createTrackPath(trackId: string, gainValue: number, brightness: number, pan: number): GainNode
  scheduleTrackControl(control: NativeRenderTrackControl, startAt?: number): void
  disconnect(): void
}

export function nativeBrightnessCutoff(value: number) {
  const amount = Math.max(0, Math.min(1, value))
  return 3_400 + Math.pow(amount, 0.72) * 16_000
}

/**
 * One native signal graph for realtime playback and offline export.
 *
 * Both paths receive the same per-track tone filter, acoustic stage and sampled
 * master. Callers only decide when sources are scheduled and where the final
 * output is connected; the acoustic routing itself cannot silently diverge.
 */
export function createNativeRenderGraph(
  context: BaseAudioContext,
  trackById: ReadonlyMap<string, LinearScoreTrackV2>,
  destination?: AudioNode,
  liveReading = false,
): NativeRenderGraph {
  const mix = liveReading ? createSampledMixMaster(context, 1, {
    ...SAMPLED_MIX_MASTER_PROFILE, roomMix: .95, roomPredelaySeconds: .022, roomLowpassHz: 5900,
  }) : createSampledMixMaster(context, 1)
  // Music Brain writes low-velocity, low-gain beds. Apply headroom calibration
  // ahead of the shared room/compressor/limiter, never after the master.
  const trim = liveReading ? context.createGain() : null
  if (trim) { trim.gain.value = 14; trim.connect(mix.input) }
  const stage = trim ? createAcousticStage(context, trim) : createAcousticStage(context, mix.input)
  const trackGain = new Map<string, GainNode>()
  const trackTone = new Map<string, BiquadFilterNode>()
  const trackNodes: AudioNode[] = []
  const automation = new Map<AudioParam, { from: number; target: number; start: number; end: number; exponential: boolean }>()

  let output = mix.output
  if (liveReading) {
    // Keep transients within the sum budget of two equal-power decks. Preserve
    // unity slope below the knee, including all soft passages and decay tails.
    const guard = context.createWaveShaper()
    guard.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = i / 2048 - 1
      return Math.abs(x) <= 0.5 ? x : Math.sign(x) * (0.5 + 0.24 * Math.tanh((Math.abs(x) - 0.5) / 0.24))
    })
    output = context.createGain()
    mix.output.connect(guard); guard.connect(output)
    trackNodes.push(guard, output)
  }
  if (destination) output.connect(destination)

  function createTrackPath(trackId: string, gainValue: number, brightness: number, pan: number) {
    const existing = trackGain.get(trackId)
    if (existing) return existing
    const semanticTrack = trackById.get(trackId)
    const gain = context.createGain(); gain.gain.value = gainValue
    const tone = context.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = Math.min(context.sampleRate * 0.45, nativeBrightnessCutoff(brightness)); tone.Q.value = 0.12
    const stageInput = stage.createTrackInput(
      semanticTrack?.instrument ?? "unknown",
      pan,
      semanticTrack ? orchestralStageIntentForTrack(semanticTrack) : undefined,
    )
    gain.connect(tone)
    if (liveReading && semanticTrack) {
      // Sustained reeds and organs have a much higher average level than a
      // struck note. Calibrate separately from authored expression automation.
      const instrument = semanticTrack.instrument
      const balance = context.createGain()
      balance.gain.value = /^(woodwinds\.|brass\.)/.test(instrument) ? 0.37
        : instrument.startsWith("keys.pipe-organ") ? 0.5
        : instrument.startsWith("strings.") && instrument !== "strings.harp" ? 0.76 : 1
      tone.connect(balance); balance.connect(stageInput); trackNodes.push(balance)
    } else tone.connect(stageInput)
    trackNodes.push(gain, tone)
    trackGain.set(trackId, gain); trackTone.set(trackId, tone)
    return gain
  }

  function scheduleTrackControl(control: NativeRenderTrackControl, startAt = 0) {
    const gain = trackGain.get(control.trackId)
    const tone = trackTone.get(control.trackId)
    const at = startAt + control.timeSeconds
    if (gain && control.gain !== null) {
      schedule(gain.gain, Math.max(0, control.gain), at, control.rampSeconds, false)
    }
    if (tone && control.brightness !== null) {
      const cutoff = Math.min(context.sampleRate * 0.45, nativeBrightnessCutoff(control.brightness))
      schedule(tone.frequency, cutoff, at, control.rampSeconds, true)
    }
  }

  function schedule(param: AudioParam, target: number, at: number, seconds: number, exponential: boolean) {
    const previous = automation.get(param)
    let from = param.value
    if (previous) {
      const progress = previous.end > previous.start ? Math.max(0, Math.min(1, (at - previous.start) / (previous.end - previous.start))) : 1
      from = previous.exponential ? previous.from * (previous.target / previous.from) ** progress : previous.from + (previous.target - previous.from) * progress
    }
    param.cancelScheduledValues(at)
    // Cancelling a future endpoint also removes its preceding ramp. Restore the
    // truncated ramp, otherwise an interrupted crescendo becomes a held step.
    if (previous && previous.start < at && previous.end > at) {
      if (previous.exponential) param.exponentialRampToValueAtTime(from, at)
      else param.linearRampToValueAtTime(from, at)
    } else param.setValueAtTime(from, at)
    if (seconds > 0) {
      if (exponential) param.exponentialRampToValueAtTime(target, at + seconds)
      else param.linearRampToValueAtTime(target, at + seconds)
    } else param.setValueAtTime(target, at)
    automation.set(param, { from, target, start: at, end: at + Math.max(0, seconds), exponential })
  }

  return {
    mix,
    stage,
    trackGain,
    trackTone,
    output,
    createTrackPath,
    scheduleTrackControl,
    disconnect() {
      for (const node of trackNodes) node.disconnect()
      stage.disconnect()
      trim?.disconnect()
      mix.disconnect()
    },
  }
}
