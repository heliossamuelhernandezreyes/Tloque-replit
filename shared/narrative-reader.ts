import type { ExperienceProfileV1, NarrativeRuntimeDecision, NarrativeRuntimeState } from "./narrative"

export function resolveNarrativeRegion(
  profile: ExperienceProfileV1,
  progressInput: number,
  state: NarrativeRuntimeState,
  observedConfidence: number,
  minimumConfidence = 0.65,
): NarrativeRuntimeDecision {
  const progress = Math.min(1, Math.max(0, Number.isFinite(progressInput) ? progressInput : state.lastProgress))
  const confidence = Math.min(1, Math.max(0, Number.isFinite(observedConfidence) ? observedConfidence : 0))
  const active = state.activeRegionId
    ? profile.regions.find(region => region.id === state.activeRegionId) ?? null
    : null

  // Una banda pequeña evita que el runtime oscile cuando la zona de atención
  // queda sobre un límite. Ante incertidumbre siempre conserva el estado.
  const hysteresis = 0.015
  if (active && progress >= active.startProgress - hysteresis && progress <= active.endProgress + hysteresis) {
    return { region: active, changed: false, reason: "held" }
  }
  if (confidence < minimumConfidence) {
    return { region: active, changed: false, reason: "low-confidence" }
  }

  const candidate = profile.regions.find(region =>
    progress >= region.startProgress && progress <= region.endProgress && region.confidence >= minimumConfidence,
  ) ?? null
  if (!candidate) return { region: active, changed: false, reason: "no-region" }
  if (candidate.id === active?.id) return { region: active, changed: false, reason: "held" }
  return { region: candidate, changed: true, reason: "entered" }
}

export function narrativeParagraphsFor(content: string): string[] {
  const paragraphs = content
    .split(/\n\s*\n/g)
    .map(part => part.trim())
    .filter(Boolean)
  return paragraphs.length > 0 ? paragraphs : [""]
}

export function paragraphCountFor(content: string): number {
  return narrativeParagraphsFor(content).length
}
