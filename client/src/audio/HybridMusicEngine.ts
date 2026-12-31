import { LiveReadingRenderer } from "@shared/live-reading"
import { linearScoreRecipeFor, type LinearScoreRecipe } from "@shared/audio"
import { instrumentManifestById } from "@shared/instrument-manifest"
import { MusicEngine, type MusicCue, type MusicState } from "./MusicEngine"
import type { MusicBrainAudioLayer, MusicBrainScoreV1 } from "@shared/music-brain"
import { renderMusicBrainRegion } from "@shared/music-brain-renderer"
import { LinearScoreEngine } from "./LinearScoreEngine"
import { NativeCrossfadeScoreEngine } from "./NativeCrossfadeScoreEngine"
import { ProceduralMusicEngine } from "./ProceduralMusicEngine"
import { SoundFontMusicEngine } from "./SoundFontMusicEngine"
import { NATIVE_AUTO_MODULE_ID } from "./NativeAutoModule"
import { AdaptiveLayerMusicEngine } from "./AdaptiveLayerMusicEngine"
import { adaptiveLayersForRegion } from "./AdaptiveScoreLayers"
import { ORCHESTRAL_SYNTH_MODULE_ID } from "@shared/orchestral-synthesis"

type Listener = (state: MusicState, cue: MusicCue | null) => void
type Engine = Pick<MusicEngine, "play" | "pause" | "resume" | "stop" | "dispose" | "setMasterVolume" | "setDucked" | "setNarrativeDirection">

export class HybridMusicEngine {
  private readonly stream: MusicEngine
  private readonly procedural: ProceduralMusicEngine
  private readonly soundfont: SoundFontMusicEngine
  private readonly score: LinearScoreEngine
  private readonly nativeScore: NativeCrossfadeScoreEngine
  private readonly adaptive: AdaptiveLayerMusicEngine
  private active: Engine | null = null
  private master = 0.35
  private ducked = false
  private state: MusicState = "idle"
  private readonly live = new LiveReadingRenderer()
  private narrativeScore: MusicBrainScoreV1 | null = null
  private adaptiveLayers: readonly MusicBrainAudioLayer[] = []
  private narrativeCue: MusicCue | null = null
  private renderedRegionId: string | null = null
  private direction: { intensity: number; silence: boolean; seconds: number; regionId?: string } = {
    intensity: 0,
    silence: false,
    seconds: 1,
  }
  private playbackToken = 0
  private playbackQueue: Promise<void> = Promise.resolve()
  private silenceTimer = 0
  private paused = false
  private disposed = false
  private deferredCue: MusicCue | null = null
  private metadataRevision = 0
  private readonly listener: Listener

  constructor(listener: Listener) {
    this.listener = listener
    const report = (owner: () => Engine): Listener => (state, cue) => {
      if (this.disposed || this.active !== owner()) return
      this.state = this.paused && ["playing", "crossfading", "loading"].includes(state) ? "paused" : state
      this.listener(this.state, cue)
    }
    this.stream = new MusicEngine(report(() => this.stream))
    this.procedural = new ProceduralMusicEngine(report(() => this.procedural))
    this.soundfont = new SoundFontMusicEngine(report(() => this.soundfont))
    this.score = new LinearScoreEngine(report(() => this.score))
    this.nativeScore = new NativeCrossfadeScoreEngine(report(() => this.nativeScore))
    this.adaptive = new AdaptiveLayerMusicEngine(report(() => this.adaptive))
  }

  async play(cue: MusicCue): Promise<void> {
    if (this.disposed) return
    this.paused = false; this.deferredCue = null
    if (this.state === "loading") { this.active?.stop(); this.playbackQueue = Promise.resolve() }
    const token = ++this.playbackToken
    window.clearTimeout(this.silenceTimer)
    if (!cue.liveReading) this.live.clear()
    if (cue.sourceType === "procedural" && (this.narrativeScore || cue.liveReading)) {
      this.narrativeCue = cue
      const { rendered, adaptiveLayers } = this.regionFor(cue)
      if (!rendered.silence && adaptiveLayers.length) {
        this.renderedRegionId = rendered.regionId
        await this.enqueuePlayback({ ...cue, sourceType: "adaptive", adaptiveLayers, loop: true }, token)
        return
      }
      if (rendered.recipe) {
        this.renderedRegionId = rendered.regionId
        await this.enqueuePlayback({ ...cue, sourceType: "score", recipe: rendered.recipe, loop: true, adaptiveDwell: true }, token)
        return
      }
      if (rendered.silence) {
        this.renderedRegionId = rendered.regionId
        this.active?.stop()
        this.active = null
        this.state = "playing"
        this.listener("playing", cue)
        return
      }
    } else {
      this.narrativeCue = null
      this.renderedRegionId = null
    }
    await this.enqueuePlayback(cue, token)
  }

  private regionFor(cue: MusicCue) {
    if (cue.liveReading) {
      const rendered = this.live.render(cue.liveReading, this.narrativeScore, this.direction.regionId)
      return { rendered, adaptiveLayers: [] }
    }
    const score = this.narrativeScore!
    const rendered = renderMusicBrainRegion(score, this.direction.regionId)
    return { rendered, adaptiveLayers: adaptiveLayersForRegion(score, this.adaptiveLayers, rendered.regionId) }
  }

  private async playResolved(cue: MusicCue, token: number): Promise<void> {
    if (this.disposed || token !== this.playbackToken) return
    if (this.paused) { this.deferredCue = cue; return }
    let resolvedCue = cue
    let nativeAuto = false
    let scoreRecipe: LinearScoreRecipe | null = null
    if (cue.sourceType === "score") {
      try {
        const recipe = linearScoreRecipeFor(cue.recipe)
        scoreRecipe = recipe
        if (recipe.version === 2) {
          nativeAuto = recipe.plan.moduleId === NATIVE_AUTO_MODULE_ID || recipe.plan.moduleId === ORCHESTRAL_SYNTH_MODULE_ID
          if (recipe.plan.moduleId !== "builtin" && !nativeAuto && !cue.instrumentManifestId) {
            resolvedCue = { ...cue, instrumentManifestId: recipe.plan.moduleId }
          }
        }
      } catch {
        // The concrete score renderer owns malformed recipe reporting.
      }
    }

    const AudioContextClass = typeof window !== "undefined"
      ? window.AudioContext || (window as any).webkitAudioContext
      : null
    const nativeManifest = resolvedCue.sourceType === "score"
      ? instrumentManifestById(resolvedCue.instrumentManifestId)
      : null
    let useNativeAcoustic = resolvedCue.sourceType === "score"
      && (nativeAuto || Boolean(nativeManifest && nativeManifest.id !== "gm-orchestral-strings" && !resolvedCue.packUrl))

    // The native renderer resolves each track independently. Missing packages
    // use its bounded per-track fallback instead of collapsing the entire score.
    if (useNativeAcoustic && !scoreRecipe) useNativeAcoustic = false

    const needsWorklet = resolvedCue.sourceType === "soundfont"
      || (resolvedCue.sourceType === "score" && Boolean(resolvedCue.packUrl) && !useNativeAcoustic)
    const canUseRequestedEngine = Boolean(AudioContextClass)
      && (!needsWorklet || Boolean(AudioContextClass && "audioWorklet" in AudioContextClass.prototype))
    if (resolvedCue.sourceType !== "stream" && resolvedCue.sourceType !== "adaptive" && !canUseRequestedEngine) {
      if (resolvedCue.url && !resolvedCue.liveReading) {
        // Stay within this queue entry: enqueueing play() here would wait on
        // the very promise currently executing and permanently block playback.
        resolvedCue = { ...resolvedCue, sourceType: "stream" }
      } else {
        this.listener("error", resolvedCue)
        return
      }
    }

    const next: Engine = resolvedCue.sourceType === "procedural"
      ? this.procedural
      : resolvedCue.sourceType === "adaptive" ? this.adaptive
      : resolvedCue.sourceType === "soundfont" ? this.soundfont
        : resolvedCue.sourceType === "score" ? (useNativeAcoustic ? this.nativeScore : this.score)
          : this.stream
    const previous = this.active
    this.active = next
    if (previous && previous !== next) previous.stop()
    next.setMasterVolume(this.master)
    next.setDucked(this.ducked)
    await next.play(resolvedCue)
    if (this.disposed || token !== this.playbackToken) return
    if (this.paused) next.pause()
    next.setNarrativeDirection(
      this.direction.intensity,
      this.direction.silence,
      this.direction.seconds,
      this.direction.regionId,
    )
  }
  setMasterVolume(value: number) { this.master = value; this.active?.setMasterVolume(value) }
  setDucked(value: boolean) { this.ducked = value; this.active?.setDucked(value) }
  setExperience(score: MusicBrainScoreV1 | null, layers: readonly MusicBrainAudioLayer[]) {
    this.narrativeScore = score; this.adaptiveLayers = layers
    this.procedural.setNarrativeScore(score)
    this.refreshMetadata()
  }
  setNarrativeScore(score: MusicBrainScoreV1 | null) { this.setExperience(score, this.adaptiveLayers) }
  setAdaptiveLayers(layers: readonly MusicBrainAudioLayer[]) { this.setExperience(this.narrativeScore, layers) }
  private refreshMetadata() {
    const revision = ++this.metadataRevision
    this.renderedRegionId = null
    if (!this.narrativeScore) return
    // Legacy setters in the same turn also commit as one snapshot.
    queueMicrotask(() => {
      if (revision !== this.metadataRevision || this.disposed || this.paused || !this.narrativeCue) return
      if (this.state === "playing" || this.state === "crossfading" || this.state === "loading") {
        if (this.state === "loading") { this.active?.stop(); this.playbackQueue = Promise.resolve() }
        this.renderedRegionId = null; void this.playNarrativeRegion()
      }
    })
  }
  setNarrativeDirection(intensity: number, silence: boolean, seconds: number, regionId?: string) {
    this.direction = { intensity, silence, seconds, regionId }
    this.active?.setNarrativeDirection(intensity, silence, seconds, regionId)
    if (silence && regionId && regionId !== this.renderedRegionId && this.narrativeCue && this.narrativeScore
      && (this.state === "playing" || this.state === "crossfading")) {
      this.enterNarrativeSilence(regionId, seconds)
      return
    }
    if (!silence && regionId && regionId !== this.renderedRegionId && this.narrativeCue && this.narrativeScore
      && (this.state === "playing" || this.state === "crossfading")) {
      void this.playNarrativeRegion()
    }
  }
  pause() {
    this.paused = true
    window.clearTimeout(this.silenceTimer)
    if (this.active) this.active.pause()
    else if (this.narrativeCue) { this.state = "paused"; this.listener("paused", this.narrativeCue) }
  }
  async resume() {
    if (this.disposed) return
    this.paused = false
    if (this.deferredCue) { const cue = this.deferredCue; this.deferredCue = null; await this.enqueuePlayback(cue, this.playbackToken); return }
    await this.active?.resume()
    if (!this.active && this.narrativeCue && !this.direction.regionId && this.renderedRegionId) {
      this.state = "playing"; this.listener("playing", this.narrativeCue); return
    }
    if (this.direction.silence && this.direction.regionId && this.active) this.enterNarrativeSilence(this.direction.regionId, this.direction.seconds)
    if (!this.active && this.narrativeCue && this.direction.silence) { this.state = "playing"; this.listener("playing", this.narrativeCue) }
    if (!this.direction.silence && this.direction.regionId !== this.renderedRegionId && this.narrativeCue && this.narrativeScore) {
      await this.playNarrativeRegion()
    }
  }
  stop() {
    this.playbackToken += 1; this.metadataRevision += 1; this.deferredCue = null; this.paused = false
    this.playbackQueue = Promise.resolve()
    window.clearTimeout(this.silenceTimer)
    this.live.clear()
    if (this.active) this.active.stop()
    else { this.state = "idle"; this.listener("idle", null) }
    this.active = null
    this.narrativeCue = null
    this.renderedRegionId = null
  }
  dispose() {
    this.stop(); this.disposed = true
    window.clearTimeout(this.silenceTimer)
    this.stream.dispose()
    this.procedural.dispose()
    this.soundfont.dispose()
    this.score.dispose()
    this.nativeScore.dispose()
    this.adaptive.dispose()
    this.active = null
  }

  private async playNarrativeRegion() {
    if (!this.narrativeCue || !this.narrativeScore) return
    const { rendered, adaptiveLayers } = this.regionFor(this.narrativeCue)
    if (rendered.regionId === this.renderedRegionId) return
    if (rendered.silence) {
      this.direction.silence = true
      this.active?.setNarrativeDirection(0, true, this.direction.seconds, rendered.regionId)
      this.enterNarrativeSilence(rendered.regionId, this.direction.seconds)
      return
    }
    if (!rendered.recipe && !adaptiveLayers.length) return
    const token = ++this.playbackToken
    this.renderedRegionId = rendered.regionId
    await this.enqueuePlayback({
      ...this.narrativeCue,
      sourceType: adaptiveLayers.length ? "adaptive" : "score",
      recipe: adaptiveLayers.length ? undefined : rendered.recipe,
      adaptiveLayers: adaptiveLayers.length ? adaptiveLayers : undefined,
      loop: true,
      crossfadeSeconds: Math.max(this.narrativeCue.crossfadeSeconds, this.direction.seconds),
      adaptiveDwell: true,
    }, token)
  }

  private enterNarrativeSilence(regionId: string, seconds: number) {
    this.renderedRegionId = regionId
    window.clearTimeout(this.silenceTimer)
    const retiring = this.active
    if (!retiring) {
      this.state = "playing"
      this.listener("playing", this.narrativeCue)
      return
    }
    this.state = "crossfading"
    this.listener("crossfading", this.narrativeCue)
    this.silenceTimer = window.setTimeout(() => {
      if (this.paused || this.disposed || !this.direction.silence || this.renderedRegionId !== regionId || this.active !== retiring) return
      retiring.stop()
      this.active = null
      this.state = "playing"
      this.listener("playing", this.narrativeCue)
    }, Math.max(0.25, Math.min(30, seconds)) * 1_000)
  }

  private enqueuePlayback(cue: MusicCue, token: number): Promise<void> {
    const task = this.playbackQueue.then(() => this.playResolved(cue, token))
    this.playbackQueue = task.catch(() => undefined)
    return task
  }
}
