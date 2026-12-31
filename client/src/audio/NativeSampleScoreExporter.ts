import { scheduleReadingVoice } from "./ReadingEnsemble"
import { linearScoreRecipeFor } from "@shared/audio"
import { ORCHESTRAL_SYNTH_MODULE_ID } from "@shared/orchestral-synthesis"
import { hybridSourceMasterApproved } from "@shared/native-hybrid-approval-registry"
import { buildNativeHybridPerformancePlan, buildNativeHybridRenderUnits } from "@shared/native-hybrid-performance"
import { nativeHybridForInstrument, type NativeHybridSource } from "@shared/native-hybrid-source"
import type { CalibratedHybridSource } from "@shared/native-hybrid-calibration"
import { nativePhysicalModelByModuleId } from "@shared/native-acoustic-source"
import { analyzeAudioBuffer } from "./AudioRenderAnalysis"
import { scheduleHybridPhysicalOverlay } from "./HybridPhysicalOverlay"
import { scheduleHybridBowedStringPhrase } from "./PhysicalBowedStringOverlay"
import { NativeDecodeBudget, NativeSamplePackPlayer } from "./NativeSamplePackEngine"
import { buildNativeSampleScorePlan, nativeSampleVoiceEnvelope, type NativeSampleScorePlan } from "./NativeSampleScorePlan"
import { nativeModuleGroupsForRecipe, recipeForNativeModule, NATIVE_AUTO_MODULE_ID } from "./NativeAutoModule"
import { buildNativeRecipeIndex, nativeTrackAtTime } from "./NativeRecipeIndex"
import { createNativeRenderGraph } from "./NativeRenderGraph"
import { assessNativePremiumReadiness, premiumReadinessError } from "./NativePremiumReadiness"
import { encodeAudioBufferToWav, type ScoreExportOptions, type ScoreExportQuality } from "./ScoreExporter"
import { schedulePhysicalReedVoice } from "./PhysicalReedModel"
import { scheduleFallbackSynthVoice } from "./FallbackScoreSynth"
import { reserveOrchestralSynthSources, scheduleOrchestralSynthVoice } from "./OrchestralSynthVoice"
import { buildOrchestralSynthPlan, buildOrchestralSynthRenderUnits } from "./OrchestralSynthPlan"
import { isBowedOrchestralString, prepareOrchestralStringDsp, scheduleOrchestralStringPhrase } from "./OrchestralStringVoice"
import { buildPerformedRecipeV2 } from "./PerformanceEngine"
import { scoreTrackExpression, scoreTrackTimbre } from "./ScoreAudioMath"
import { fetchAudioResource } from "./AudioResourceCache"

const MAX_OFFLINE_FLOAT_BYTES = 220 * 1024 * 1024
const MAX_OFFLINE_TOTAL_FLOAT_BYTES = 300 * 1024 * 1024

type HybridExportMode = "none" | "quality"
export interface NativeSampleScoreExportOptions extends ScoreExportOptions {
  /** Reproduce the local reader calibration for a synth-only listening test. */
  liveReading?: boolean
  hybridMode?: HybridExportMode
  /** Diagnostic/certification renders must never become builtin synthesis after preflight. */
  strictNativeSources?: boolean
  /** Lab-only exact-version tuning. Rejected in Master and never persisted as approval. */
  hybridCalibrationSource?: CalibratedHybridSource
}
interface LoadedOfflinePlan { moduleId: string; plan: NativeSampleScorePlan }

export interface NativeSamplePackPreflightItem {
  moduleId: string
  trackIds: readonly string[]
  instruments: readonly string[]
  status: "ready" | "missing" | "invalid"
  message?: string
}
export interface NativeSamplePackPreflight {
  ready: boolean
  items: readonly NativeSamplePackPreflightItem[]
  missing: readonly NativeSamplePackPreflightItem[]
}

function nativeSampleQuality(value: unknown, options: ScoreExportOptions) {
  const recipe = linearScoreRecipeFor(value)
  const recipeQuality: ScoreExportQuality = recipe.version === 2
    ? recipe.plan.quality === "core" ? "preview" : recipe.plan.quality
    : "studio"
  const requested: ScoreExportQuality = options.quality ?? recipeQuality
  return requested === "preview"
    ? { quality: requested, sampleRate: 32_000, bitDepth: 16 as const, tail: 2.5 }
    : { quality: requested, sampleRate: recipe.version === 2 && recipe.plan.moduleId === ORCHESTRAL_SYNTH_MODULE_ID && requested === "master" ? 96_000 : 48_000, bitDepth: 24 as const, tail: requested === "master" ? 8 : 5 }
}
function assertNotAborted(signal?: AbortSignal) { if (signal?.aborted) throw new DOMException("Exportación cancelada", "AbortError") }
function modulePackUrlFor(recipe: ReturnType<typeof linearScoreRecipeFor>, moduleId: string, packUrl?: string) {
  if (recipe.version !== 2) throw new Error("La partitura no usa módulos nativos")
  if (recipe.plan.moduleId === NATIVE_AUTO_MODULE_ID) return `/api/audio/sample-packs/modules/${encodeURIComponent(moduleId)}.json`
  if (!packUrl?.startsWith("/api/audio/sample-packs/modules/")) throw new Error("El módulo nativo debe provenir del almacenamiento interno de Tloque")
  return packUrl
}
function hybridEnabledForExport(source: NativeHybridSource, quality: ScoreExportQuality, mode: HybridExportMode) {
  if (mode === "none" || quality === "preview") return false
  return quality !== "master" || hybridSourceMasterApproved(source)
}
function calibratedHybridSource(source: NativeHybridSource, candidate?: CalibratedHybridSource) {
  if (!candidate?.calibrationTuning || candidate.instrumentId !== source.instrumentId) return source
  return candidate
}
function decodedFloatBytes(buffers: ReadonlyMap<string, AudioBuffer>) {
  let bytes = 0
  for (const buffer of buffers.values()) bytes += buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT
  return bytes
}

export async function preflightNativeSamplePacks(value: unknown, packUrl?: string, signal?: AbortSignal): Promise<NativeSamplePackPreflight> {
  const recipe = linearScoreRecipeFor(value)
  if (recipe.version !== 2 || recipe.plan.moduleId === "builtin") return { ready: true, items: [], missing: [] }
  if (recipe.plan.moduleId === ORCHESTRAL_SYNTH_MODULE_ID) return { ready: true, items: [], missing: [] }
  const groups = nativeModuleGroupsForRecipe(recipe), trackById = new Map(recipe.plan.tracks.map(track => [track.id, track])), items: NativeSamplePackPreflightItem[] = []
  for (const group of groups) {
    assertNotAborted(signal)
    const instruments = [...new Set(group.trackIds.map(id => trackById.get(id)?.instrument).filter((value): value is string => Boolean(value)))]
    if (nativePhysicalModelByModuleId(group.moduleId)) {
      items.push({ moduleId: group.moduleId, trackIds: group.trackIds, instruments, status: "ready" })
      continue
    }
    const url = modulePackUrlFor(recipe, group.moduleId, packUrl)
    try {
      const response = await fetchAudioResource(url)
      if (!response.ok) { items.push({ moduleId: group.moduleId, trackIds: group.trackIds, instruments, status: "missing", message: `HTTP ${response.status}` }); continue }
      const manifest = await response.json().catch(() => null) as { instrumentManifestId?: string } | null
      if (!manifest || manifest.instrumentManifestId !== group.moduleId) { items.push({ moduleId: group.moduleId, trackIds: group.trackIds, instruments, status: "invalid", message: "El manifest publicado no corresponde al módulo solicitado" }); continue }
      items.push({ moduleId: group.moduleId, trackIds: group.trackIds, instruments, status: "ready" })
    } catch (error) {
      if (signal?.aborted) throw error
      items.push({ moduleId: group.moduleId, trackIds: group.trackIds, instruments, status: "missing", message: error instanceof Error ? error.message : "No se pudo comprobar el banco" })
    }
  }
  const missing = items.filter(item => item.status !== "ready")
  return { ready: missing.length === 0, items, missing }
}

function premiumPreflightError(preflight: NativeSamplePackPreflight) {
  return [
    `Master premium requiere todos los bancos acústicos nativos. Faltan ${preflight.missing.length}.`,
    ...preflight.missing.map(item => `• ${item.instruments.join(", ") || "instrumento"} → module:${item.moduleId}`),
    "Abre Instrumentos premium e instala los bancos faltantes. Tloque no sustituirá silenciosamente estos instrumentos por síntesis base.",
  ].join("\n")
}
function strictNativePreflightError(preflight: NativeSamplePackPreflight) {
  return [
    "El render acústico estricto requiere los bancos nativos reales y no permite síntesis fallback.",
    ...preflight.missing.map(item => `• ${item.instruments.join(", ") || "instrumento"} → module:${item.moduleId}${item.message ? ` (${item.message})` : ""}`),
  ].join("\n")
}
export async function renderTloqueScoreWithNativeSamplePackToWav(
  value: unknown,
  packUrl: string,
  options: NativeSampleScoreExportOptions = {},
): Promise<Blob> {
  const recipe = linearScoreRecipeFor(value)
  if (recipe.version !== 2 || recipe.plan.moduleId === "builtin") throw new Error("La partitura no solicita paquetes nativos")
  const orchestralSynthesis = recipe.plan.moduleId === ORCHESTRAL_SYNTH_MODULE_ID
  if (orchestralSynthesis && options.strictNativeSources) throw new Error("Síntesis orquestal no es una fuente acústica grabada y no puede usarse para certificación nativa")
  if (!orchestralSynthesis && recipe.plan.moduleId !== NATIVE_AUTO_MODULE_ID && !packUrl.startsWith("/api/audio/sample-packs/modules/")) throw new Error("El módulo nativo debe provenir del almacenamiento interno de Tloque")
  const profile = nativeSampleQuality(recipe, options), hybridMode = options.hybridMode ?? "quality"
  if (options.hybridCalibrationSource) {
    if (profile.quality === "master") throw new Error("Master no admite ajustes híbridos efímeros; promueve y versiona la calibración antes de certificar")
    const candidate = options.hybridCalibrationSource
    const registered = nativeHybridForInstrument(candidate.instrumentId)
    const exactIdentity = registered &&
      registered.kind === candidate.kind &&
      registered.engineVersion === candidate.engineVersion &&
      registered.physicalLayer === candidate.physicalLayer &&
      registered.baseSource === candidate.baseSource &&
      registered.approval === candidate.approval &&
      registered.masterApproved === candidate.masterApproved &&
      registered.midiMin === candidate.midiMin &&
      registered.midiMax === candidate.midiMax &&
      registered.wet === candidate.wet
    const scoreUsesInstrument = recipe.plan.tracks.some(track => track.instrument === candidate.instrumentId)
    if (!candidate.calibrationTuning || !exactIdentity || !scoreUsesInstrument) throw new Error("La calibración híbrida no corresponde exactamente a la fuente y obra del laboratorio")
  }
  assertNotAborted(options.signal); options.onProgress?.(0.01)
  const preflight = await preflightNativeSamplePacks(recipe, packUrl, options.signal)
  if (!preflight.ready) {
    if (profile.quality === "master") throw new Error(premiumPreflightError(preflight))
    if (options.strictNativeSources) throw new Error(strictNativePreflightError(preflight))
  }
  if (profile.quality === "master" && !orchestralSynthesis) {
    const readiness = await assessNativePremiumReadiness(recipe, options.signal)
    if (!readiness.ready) throw new Error(premiumReadinessError(readiness))
  }

  options.onProgress?.(0.03)
  const { performance: universalPerformance, recipe: performedRecipe } = buildPerformedRecipeV2(recipe)
  const performedByOriginal = new Map(recipe.plan.events.map((event, eventIndex) => [event, performedRecipe.plan.events[eventIndex]] as const))
  const decisionByOriginal = new Map(recipe.plan.events.map((event, eventIndex) => [event, universalPerformance.decisionForEvent(eventIndex)] as const))
  const conductorByOriginal = new Map(recipe.plan.events.map((event, eventIndex) => [event, universalPerformance.decisionForEvent(eventIndex)?.conductor] as const))
  const decodeContext = new OfflineAudioContext(2, 1, profile.sampleRate)
  const decodedByUrl = new Map<string, AudioBuffer>()
  const decodeBudget = new NativeDecodeBudget(MAX_OFFLINE_TOTAL_FLOAT_BYTES), loaded: LoadedOfflinePlan[] = []
  const groups = orchestralSynthesis ? [] : nativeModuleGroupsForRecipe(recipe)
  const physicalGroups = groups.filter(group => nativePhysicalModelByModuleId(group.moduleId))
  const sampleGroups = groups.filter(group => !nativePhysicalModelByModuleId(group.moduleId))
  const unavailableModules = new Set(preflight.missing.map(item => item.moduleId))
  const fallbackTrackIds = new Set<string>(orchestralSynthesis ? recipe.plan.tracks.map(track => track.id) : [])
  for (const group of sampleGroups) if (unavailableModules.has(group.moduleId)) group.trackIds.forEach(trackId => fallbackTrackIds.add(trackId))
  for (let index = 0; index < sampleGroups.length; index += 1) {
    const group = sampleGroups[index]
    if (unavailableModules.has(group.moduleId)) continue
    const decodePlayer = new NativeSamplePackPlayer(decodeContext, decodedByUrl, {signal: options.signal, budget: decodeBudget}), url = modulePackUrlFor(recipe, group.moduleId, packUrl)
    let pack
    try { pack = await decodePlayer.loadPack(url) }
    catch (error) {
      if (options.strictNativeSources || profile.quality === "master") throw new Error(`El banco nativo ${group.moduleId} dejó de estar disponible durante el render: ${error instanceof Error ? error.message : String(error)}`)
      group.trackIds.forEach(trackId => fallbackTrackIds.add(trackId))
      continue
    }
    try {
      if (pack.instrumentManifestId !== group.moduleId) throw new Error(`El paquete nativo ${group.moduleId} no corresponde al módulo solicitado`)
      const plan = buildNativeSampleScorePlan(recipeForNativeModule(recipe, group), pack, {
        conductorByEvent: conductorByOriginal,
        fullScoreDecisionByEvent: decisionByOriginal,
      }), decoded = await decodePlayer.preload(plan.zones)
      plan.zones.forEach((zone, i) => { const buffer = decoded[i]; if (buffer) decodedByUrl.set(zone.sampleUrl, buffer) })
      loaded.push({ moduleId: group.moduleId, plan })
    } catch (error) {
      if (options.strictNativeSources || profile.quality === "master") throw new Error(`El banco nativo ${group.moduleId} no pudo cubrir o decodificar la obra: ${error instanceof Error ? error.message : String(error)}`)
      group.trackIds.forEach(trackId => fallbackTrackIds.add(trackId))
    }
    if (decodedFloatBytes(decodedByUrl) > MAX_OFFLINE_TOTAL_FLOAT_BYTES) throw new Error("Las muestras decodificadas exceden la memoria segura del navegador móvil; reduce instrumentos o exporta por movimientos")
    options.onProgress?.(0.04 + ((index + 1) / Math.max(1, sampleGroups.length)) * 0.08); assertNotAborted(options.signal)
  }

  let naturalEnd = recipe.plan.totalSeconds
  for (const { plan } of loaded) {
    for (const voice of plan.voices) if (voice.oneShot) { const physical = decodedByUrl.get(voice.sampleUrl)?.duration ?? 0; naturalEnd = Math.max(naturalEnd, voice.startSeconds + physical / Math.max(0.01, voice.playbackRate)) }
    for (const voice of plan.auxiliaryVoices) { const physical = decodedByUrl.get(voice.sampleUrl)?.duration ?? 0; naturalEnd = Math.max(naturalEnd, voice.startSeconds + physical / Math.max(0.01, voice.playbackRate)) }
  }
  const hybridTail = hybridMode === "none" || profile.quality === "preview" ? 0 : 7
  const durationSeconds = Math.max(recipe.plan.totalSeconds, naturalEnd) + Math.max(profile.tail, hybridTail), totalFrames = Math.ceil(durationSeconds * profile.sampleRate), floatBytes = totalFrames * 2 * Float32Array.BYTES_PER_ELEMENT
  if (floatBytes > MAX_OFFLINE_FLOAT_BYTES) throw new Error("La obra muestreada excede la memoria segura del navegador móvil; expórtala por movimientos")
  if (floatBytes + decodedFloatBytes(decodedByUrl) > MAX_OFFLINE_TOTAL_FLOAT_BYTES) throw new Error("El render y sus muestras exceden juntos la memoria segura del navegador móvil; expórtalo por movimientos")

  options.onProgress?.(0.20)
  const context = new OfflineAudioContext(2, totalFrames, profile.sampleRate)
  if (!orchestralSynthesis || (!options.liveReading && recipe.plan.tracks.some(track => isBowedOrchestralString(track.instrument)))) await prepareOrchestralStringDsp(context)
  const index = buildNativeRecipeIndex(recipe)
  const gestureByEventIndex = new Map(universalPerformance.events.map(decision => [decision.eventIndex, decision.gesture] as const))
  const conductorByEventIndex = new Map(universalPerformance.events.map(decision => [decision.eventIndex, decision.conductor] as const))
  const hybridPerformance = orchestralSynthesis ? null : buildNativeHybridPerformancePlan(performedRecipe, gestureByEventIndex, conductorByEventIndex)
  const graph = createNativeRenderGraph(context, index.trackById, context.destination, orchestralSynthesis && options.liveReading)
  for (const track of recipe.plan.tracks) {
    const timbre = scoreTrackTimbre(track)
    graph.createTrackPath(track.id, track.gain * timbre.level * scoreTrackExpression(track), track.brightness, track.pan)
  }
  for (const control of recipe.plan.controls) {
    const track = index.trackById.get(control.trackId)
    if (!track || (control.expression === null && control.brightness === null)) continue
    const timbre = scoreTrackTimbre(track)
    graph.scheduleTrackControl({
      trackId: control.trackId,
      timeSeconds: control.timeSeconds,
      rampSeconds: control.rampSeconds,
      gain: control.expression === null ? null : Math.max(0, Math.min(1.5, track.gain * timbre.level * control.expression)),
      brightness: control.brightness,
    })
  }

  const scheduled: Promise<unknown>[] = []
  for (const { plan } of loaded) {
    const player = new NativeSamplePackPlayer(context, decodedByUrl), zoneById = new Map(plan.zones.map(zone => [zone.id, zone]))
    for (const voice of plan.voices) {
      const destination = graph.trackGain.get(voice.trackId), zone = zoneById.get(voice.zoneId)
      if (!destination || !zone) continue
      scheduled.push(player.playSelection({ zone, playbackRate: voice.playbackRate, gain: voice.sampleGain }, voice.startSeconds, voice.durationSeconds, destination, 0, voice.oneShot, nativeSampleVoiceEnvelope(voice)))
    }
    for (const auxiliary of plan.auxiliaryVoices) {
      const destination = graph.trackGain.get(auxiliary.trackId), zone = zoneById.get(auxiliary.zoneId)
      if (!destination || !zone) continue
      scheduled.push(player.playSelection({ zone, playbackRate: auxiliary.playbackRate, gain: auxiliary.sampleGain }, auxiliary.startSeconds, auxiliary.durationSeconds, destination, 0, true, auxiliary.fadeOutSeconds > 0 ? { fadeOutSeconds: auxiliary.fadeOutSeconds } : undefined))
    }
  }

  for (const group of physicalGroups) {
    const model = nativePhysicalModelByModuleId(group.moduleId)
    if (!model) continue
    const previousByTrack = new Map<string, (typeof recipe.plan.events)[number]>()
    for (const trackId of group.trackIds) {
      const track = index.trackById.get(trackId), destination = graph.trackGain.get(trackId)
      if (!track || !destination) continue
      const controls = index.controlsByTrack.get(trackId) ?? []
      for (const authoredEvent of index.eventsByTrack.get(trackId) ?? []) {
        const event = performedByOriginal.get(authoredEvent) ?? authoredEvent
        const directorDecision = decisionByOriginal.get(authoredEvent)
        const previous = previousByTrack.get(trackId)
        const authoredGap = previous ? authoredEvent.timeSeconds - (previous.timeSeconds + previous.durationSeconds) : Number.POSITIVE_INFINITY
        const legatoFromPrevious = Boolean(
          event.articulation === "legato"
          && directorDecision
          && !directorDecision.phraseStart
          && previous?.notes.length === 1
          && authoredEvent.notes.length === 1
          && previous.notes[0] !== authoredEvent.notes[0]
          && Math.abs(previous.notes[0] - authoredEvent.notes[0]) <= 12
          && authoredGap >= -0.12
          && authoredGap <= 0.08,
        )
        const effectiveTrack = nativeTrackAtTime(track, controls, event.timeSeconds)
        try {
          for (const midi of event.notes) schedulePhysicalReedVoice(context, model, { startAt: 0, event, track: effectiveTrack, midi, destination, controls, legatoFromPrevious, performanceGesture: directorDecision?.gesture, conductorGesture: directorDecision?.conductor })
        } catch (error) {
          if (options.strictNativeSources) throw error
          scheduleFallbackSynthVoice(context, destination, 0, event, track)
        }
        previousByTrack.set(trackId, authoredEvent)
      }
    }
  }

  const reading = orchestralSynthesis && options.liveReading
  const units = reading
    ? buildOrchestralSynthPlan(recipe, fallbackTrackIds, universalPerformance).map(event => ({ kind: "event" as const, event }))
    : buildOrchestralSynthRenderUnits(recipe, fallbackTrackIds, universalPerformance)
  for (const unit of units) {
    const event = unit.kind === "event" ? unit.event : unit.events[0]
    const track = index.trackById.get(event.trackId), destination = graph.trackGain.get(event.trackId)
    if (!track || !destination) continue
    const controls = index.controlsByTrack.get(track.id) ?? []
    const count = reading
      ? scheduleReadingVoice(context, destination, 0, event, track, controls)
      : unit.kind === "string-phrase"
      ? scheduleOrchestralStringPhrase(
          context,
          destination,
          0,
          unit.events,
          track,
          orchestralSynthesis ? 1 : 0.72,
          controls,
          (start, end, cost) => reserveOrchestralSynthSources(context, start, end, cost),
        )
      : scheduleOrchestralSynthVoice(context, destination, 0, event, track, orchestralSynthesis ? 1 : 0.72, controls)
    const expected = unit.kind === "string-phrase" ? unit.events.length : event.notes.length
    if (count < expected) throw new Error("El render supera el presupuesto de voces sintéticas; reduce la polifonía o exporta por secciones")
  }

  for (const unit of hybridPerformance ? buildNativeHybridRenderUnits(hybridPerformance) : []) {
    const decision = unit.kind === "event" ? unit.decision : unit.decisions[0]
    const { event } = decision
    const source = calibratedHybridSource(decision.source, options.hybridCalibrationSource)
    const track = index.trackById.get(event.trackId), destination = graph.trackGain.get(event.trackId)
    if (!track || !destination || fallbackTrackIds.has(event.trackId) || !hybridEnabledForExport(source, profile.quality, hybridMode)) continue
    const controls = index.controlsByTrack.get(event.trackId) ?? [], effectiveTrack = nativeTrackAtTime(track, controls, event.timeSeconds)
    if (unit.kind === "bowed-string-phrase") {
      scheduleHybridBowedStringPhrase(context, source, {
        startAt: 0,
        decisions: unit.decisions,
        track: effectiveTrack,
        destination,
        controls,
        calibrationTuning: options.hybridCalibrationSource?.instrumentId === source.instrumentId
          ? options.hybridCalibrationSource.calibrationTuning
          : undefined,
      })
    } else {
      for (const midi of decision.midis) scheduleHybridPhysicalOverlay(context, source, { startAt: 0, event, track: effectiveTrack, midi, destination, controls, legatoFromPrevious: decision.legatoFromPrevious, performance: decision })
    }
  }

  await Promise.all(scheduled); assertNotAborted(options.signal); options.onProgress?.(0.28)
  const rendered = await context.startRendering(); options.onProgress?.(0.82)
  options.onAnalysis?.(analyzeAudioBuffer(rendered))
  graph.disconnect()
  return encodeAudioBufferToWav(rendered, profile.bitDepth, progress => options.onProgress?.(0.82 + progress * 0.18))
}
