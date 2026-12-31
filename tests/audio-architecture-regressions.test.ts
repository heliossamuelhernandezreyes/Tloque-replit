import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

const read = (path: string) => readFileSync(path, "utf8")

test("los laboratorios A/B no vuelven a sumar overlays físicos post-master", () => {
  const winter = read("client/src/audio/ViolinWinterStressRunner.ts")
  const matrix = read("client/src/audio/HybridAbCalibrationRunner.ts")
  for (const source of [winter, matrix]) {
    assert.doesNotMatch(source, /scheduleHybridPhysicalOverlay/)
    assert.doesNotMatch(source, /physicalBus/)
    assert.match(source, /hybridMode: "none"/)
    assert.match(source, /hybridMode: "quality"/)
  }
})

test("Winter mantiene fuentes nativas estrictas durante todo el render", () => {
  const runner = read("client/src/audio/ViolinWinterStressRunner.ts")
  const exporter = read("client/src/audio/NativeSampleScoreExporter.ts")
  assert.match(runner, /strictNativeSources: true/)
  assert.match(exporter, /strictNativeSources\?: boolean/)
  assert.match(exporter, /if \(options\.strictNativeSources\) throw/)
})

test("los modelos físicos principales usan ruido determinista compartido y nunca Math.random", () => {
  for (const path of [
    "client/src/audio/OrchestralStringVoice.ts",
    "client/src/audio/PhysicalAirColumnOverlay.ts",
    "client/src/audio/PhysicalReedModel.ts",
  ]) {
    const source = read(path)
    assert.doesNotMatch(source, /Math\.random/)
    assert.match(source, /sharedDeterministicNoiseBuffer/)
    assert.match(source, /deterministicNoiseOffset/)
  }
})

test("el cache no conserva aliases mutables de manifests", () => {
  const source = read("client/src/audio/AudioResourceCache.ts")
  assert.match(source, /tloque-audio-v2/)
  assert.match(source, /\/api\/audio\/sample-packs\/modules\//)
  assert.match(source, /cache: "no-store"/)
  assert.match(source, /isMutableSamplePackAlias/)
  assert.match(source, /cacheNativeSamplePack/)
  assert.match(source, /zone\.sampleUrl/)
  assert.match(source, /sha256/)
  assert.match(source, /OFFLINE_MODULE_PREFIX/)
})

test("service worker conserva la fonoteca y la impresión descargadas entre despliegues", async () => {
  const listeners: Record<string, (event: { waitUntil(promise: Promise<unknown>): void }) => void> = {}
  const deleted: string[] = []
  let activation: Promise<unknown> | undefined
  runInNewContext(read("client/public/sw.js"), {
    self: { addEventListener: (name: string, callback: typeof listeners[string]) => { listeners[name] = callback }, clients: { claim: async () => {} } },
    caches: { keys: async () => ["tloque-shell-v1", "tloque-static-v1", "tloque-audio-v2", "tloque-print-v2", "another-app", "tloque-shell-v0", "tloque-static-v0", "tloque-audio-v3"], delete: async (name: string) => { deleted.push(name) } },
  })
  listeners.activate({ waitUntil: promise => { activation = promise } })
  await activation
  assert.deepEqual(deleted, ["tloque-shell-v0", "tloque-static-v0"])
})

test("entrega de objetos soporta caché condicional y peticiones Range", () => {
  const source = read("server/audioUploads.ts")
  assert.match(source, /Accept-Ranges", "bytes"/)
  assert.match(source, /Content-Range/)
  assert.match(source, /status\(416\)\.end\(\)/)
  assert.match(source, /status\(206\)/)
  assert.match(source, /If-None-Match/)
})

test("hay un único instalador canónico e incluye todas las fuentes PCM aprobadas", () => {
  const canonical = read("server/nativeSamplePackRoutes.ts")
  const legacy = read("server/audioUploads.ts")
  assert.match(canonical, /CURATED_INSTALLABLE_SAMPLE_PACKS/)
  assert.equal((canonical.match(/sample-pack-catalog\/:sourceId\/install/g) ?? []).length, 1)
  assert.equal((legacy.match(/sample-pack-catalog\/:sourceId\/install/g) ?? []).length, 0)
})

test("el lector puede arrancar Music Brain sin soundtrack y muestra el tier real", () => {
  const menu = read("client/src/components/ReaderAudioMenu.tsx")
  const reader = read("client/src/pages/reader.tsx")
  assert.match(menu, /if \(!musicBrain\) return null/)
  assert.match(menu, /title: "Music Brain"/)
  assert.match(menu, /playbackTier/)
  assert.match(menu, /cacheMusicBrainScoreResources/)
  assert.match(reader, /<ReaderAudioMenu .*chapterIndex=\{activeChapter\}/)
  assert.doesNotMatch(reader, /spotifyLink\) && <OptionalPanel[^>]*><ReaderAudioMenu/)
  assert.match(menu, /liveReading: \{ bookId: String\(bookId\), chapterIndex, revision, palette \}/)
  assert.match(reader, /music\.loadExperience/)
})

test("scoreId y layerIds resuelven stems publicados y el motor corrige drift", () => {
  const server = read("server/narrative.ts")
  const hybrid = read("client/src/audio/HybridMusicEngine.ts")
  const stems = read("client/src/audio/AdaptiveLayerMusicEngine.ts")
  assert.match(server, /readerAudioLayers/)
  assert.match(server, /eq\(audioAssets\.sourceType, "stream"\)/)
  assert.match(hybrid, /adaptiveLayersForRegion/)
  assert.match(hybrid, /sourceType: "adaptive"/)
  assert.match(stems, /Promise\.allSettled/)
  assert.match(stems, /currentTime - leader\.currentTime/)
  assert.match(stems, /crossfading/)
})

test("cada exportación pasa por el medidor de master antes de descargar", () => {
  const exporter = read("client/src/audio/ScoreExporter.ts")
  const sampled = read("client/src/audio/ScoreSampledExporter.ts")
  const admin = read("client/src/pages/AudioCatalogAdmin.tsx")
  assert.match(exporter, /PcmAnalysisAccumulator/)
  assert.match(sampled, /analyzeAudioBuffer/)
  assert.match(admin, /assessAudioMasteringSafety/)
  assert.match(admin, /Master rechazado por control de calidad/)
})

test("todos los renderers consumen el mismo evento del Director Universal V6", () => {
  for (const path of [
    "client/src/audio/LinearScoreEngine.ts",
    "client/src/audio/ScoreExporter.ts",
    "client/src/audio/ScoreSampledExporter.ts",
    "client/src/audio/NativeSampleScorePlan.ts",
    "client/src/audio/NativeSampleScoreEngine.ts",
    "client/src/audio/NativeSampleScoreExporter.ts",
    "client/src/audio/OrchestralSynthPlan.ts",
    "client/src/audio/NativeRuntimeBudget.ts",
  ]) {
    assert.match(read(path), /performedEventValues|buildPerformedRecipeV2/)
  }
  assert.match(read("client/src/audio/PerformanceDirector.ts"), /tloque-universal-performance-director-v6-orchestral-interpreter/)
  assert.match(read("client/src/audio/ScoreAudioMath.ts"), /tloque-score-audio-v10-sustain-layers/)
})

test("el Laboratorio enseña la fuente V2 y el flujo completo para una IA", () => {
  const admin = read("client/src/pages/AudioCatalogAdmin.tsx")
  const workbench = read("client/src/components/audio/ComposerWorkbench.tsx")
  const skill = read("skills/tloque-score/SKILL.md")
  assert.match(admin, /module \$\{ORCHESTRAL_SYNTH_MODULE_ID\}/)
  assert.match(admin, /<ComposerWorkbench/)
  assert.match(skill, /pressure=0\.\.1.*embouchure=0\.\.1.*bow=0\.\.1.*pluck=0\.\.1.*damper=0\.\.1.*coupling=0\.\.1/)
  assert.match(workbench, /href=\{SCORE_SKILL_URL\}/)
  assert.match(workbench, /buildComposerBrief\(brief\)/)
  assert.match(workbench, /buildScoreRepairPrompt\(source, validation\.diagnostics\)/)
})

test("la matriz de certificación exige banco nativo real", () => {
  const source = read("client/src/audio/HybridAbCalibrationRunner.ts")
  assert.match(source, /preflightNativeSamplePacks/)
  assert.match(source, /No se usará síntesis fallback/)
})

test("native-auto no depende del orden accidental del registry", () => {
  const source = read("client/src/audio/NativeAutoModule.ts")
  assert.match(source, /nativeModuleRank/)
  assert.match(source, /nativeModulesForInstrument/)
  assert.match(source, /localeCompare/)
  assert.doesNotMatch(source, /INSTRUMENT_MANIFEST_REGISTRY\.find\(/)
})

test("el exportador contabiliza samples decodificados además del buffer final", () => {
  const source = read("client/src/audio/NativeSampleScoreExporter.ts")
  assert.match(source, /MAX_OFFLINE_TOTAL_FLOAT_BYTES/)
  assert.match(source, /decodedFloatBytes/)
  assert.match(source, /floatBytes \+ decodedFloatBytes\(decodedByUrl\)/)
})
