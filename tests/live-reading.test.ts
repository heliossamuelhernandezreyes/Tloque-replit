import test from "node:test"
import assert from "node:assert/strict"
import { LiveReadingRenderer, localReadingScore, type LiveReading } from "../shared/live-reading"
import { LIVE_READING_VERSION, renderMusicBrainRegion } from "../shared/music-brain-renderer"
import { compileMusicBrainScore } from "../shared/music-brain"
import { ORCHESTRAL_SYNTH_MAX_SOURCES } from "../shared/orchestral-synthesis"
import { resonantStringModes } from "../shared/resonant-strings"
import { reserveOrchestralSynthSources } from "../client/src/audio/OrchestralSynthVoice"
import { buildOrchestralSynthRenderUnits } from "../client/src/audio/OrchestralSynthPlan"
import { buildPerformedRecipeV2 } from "../client/src/audio/PerformanceEngine"
import { arrangeReadingPhrase, READING_PHRASE_RULES } from "../shared/reading-phrases"
import { readingCycleGain, scheduleDeckFade } from "../client/src/audio/NativeSampleScoreEngine"

const reading: LiveReading = { bookId: "123", chapterIndex: 1, revision: 1, palette: "scene" }

test("tema estable por obra, variación por capítulo y edición, también con IDs locales", () => {
  for (const bookId of ["123", "draft-ñ", "gutenberg:19"]) {
    const entry = { ...reading, bookId }
    const first = localReadingScore(entry)
    const second = localReadingScore({ ...entry, chapterIndex: 2 })
    assert.deepEqual(first, localReadingScore(entry))
    assert.deepEqual(first.leitmotifs, second.leitmotifs)
    assert.equal(first.rootMidi, second.rootMidi)
    assert.notEqual(first.seed, second.seed)
    assert.notEqual(first.seed, localReadingScore({ ...entry, revision: 2 }).seed)
    const { plan, timeline } = compileMusicBrainScore(first)
    assert.ok(plan.regions.every(region => region.intensity <= 0.65 && region.maxPolyphony <= 6))
    assert.ok(timeline.events.some(event => event.kind === "note" && event.voice === "leitmotif"))
  }
})

test("la interpretación local preserva el ritmo, usa solo el sintetizador y respeta silencios", () => {
  const renderer = new LiveReadingRenderer()
  const base = localReadingScore(reading)
  const score = { ...base, sourceRevision: 42, regions: [
    { ...base.regions[0], id: "inicio", layerTags: ["cuerdas"] },
    { ...base.regions[0], id: "pausa", startParagraph: 10, endParagraph: 12, silence: true },
  ] }
  const original = renderMusicBrainRegion(score, "inicio").recipe!
  assert.equal(original.plan.moduleId, "native-auto")
  const rhythm = (recipe: typeof original) => recipe.plan.events.map(event => [event.timeSeconds, event.durationSeconds, event.velocity])
  for (const palette of ["scene", "piano", "strings", "woodwinds"] as const) {
    const selection = { ...reading, palette }
    const rendered = renderer.render(selection, score, "inicio")
    assert.ok(rendered.recipe)
    assert.equal(rendered.recipe.plan.moduleId, "orchestra-synth")
    assert.equal(rendered.regionId, "inicio")
    assert.deepEqual(rhythm(rendered.recipe), rhythm(original))
    assert.ok(rendered.recipe.plan.tracks.every(track => track.instrument.startsWith(palette === "scene" ? "strings" : palette)))
    assert.equal(renderer.render(selection, score, "pausa").recipe, null)
    assert.deepEqual(renderer.render(selection, score, "inicio"), rendered)
  }
  assert.equal(renderer.render({ ...reading, bookId: "321" }, score, "pausa").regionId, "book-theme")
  assert.equal(renderer.render({ ...reading, chapterIndex: 2 }, score, "pausa").regionId, "book-theme")
  assert.equal(renderer.render(reading, null).regionId, "book-theme")
  assert.equal(LIVE_READING_VERSION, "tloque-live-reading-v2")
})

test("el plan compartido en vivo y en WAV conserva los gestos del director", () => {
  const recipe = new LiveReadingRenderer().render({ ...reading, palette: "strings" }, null).recipe!
  const ids = new Set(recipe.plan.tracks.map(track => track.id))
  const plan = buildPerformedRecipeV2(recipe)
  assert.deepEqual(buildOrchestralSynthRenderUnits(recipe, ids, plan.performance), buildOrchestralSynthRenderUnits(recipe, ids))
})

test("resonancia dependiente del registro y el ataque sin exceder el presupuesto", () => {
  const modes = (note: number, velocity: number) => resonantStringModes("piano.grand", note, velocity, false, 440 * 2 ** ((note - 69) / 12), 32_000)!
  assert.ok(modes(60, 0.95).modes[4].weight > modes(60, 0.1).modes[4].weight)
  assert.ok(modes(84, 0.5).modes[0].loss > modes(48, 0.5).modes[0].loss)
  for (let midi = 21; midi <= 108; midi++) {
    const partials = modes(midi, 0.6).modes
    assert.equal(partials[0].ratio, 1)
    assert.ok(partials.length <= 7)
    assert.ok(partials.every(mode => mode.ratio * 440 * 2 ** ((midi - 69) / 12) < 32_000 * 0.42))
  }
  const ctx = { currentTime: 0 } as BaseAudioContext
  assert.equal(reserveOrchestralSynthSources(ctx, 0, 1, ORCHESTRAL_SYNTH_MAX_SOURCES + 1), false)
  assert.equal(reserveOrchestralSynthSources(ctx, 0, 1, ORCHESTRAL_SYNTH_MAX_SOURCES), true)
  assert.equal(reserveOrchestralSynthSources(ctx, 0.8, 2, 1), false)
  assert.equal(reserveOrchestralSynthSources(ctx, 1, 2, 1), true)
})

test("los dos fundidos conservan potencia incluso a mitad de la transición", () => {
  const curves: Float32Array[] = []
  const param = { setValueCurveAtTime: (curve: Float32Array) => curves.push(curve) } as unknown as AudioParam
  for (const incoming of [true, false]) scheduleDeckFade(param, 0.03, 1.5, incoming)
  assert.equal(curves[0][0], 0)
  assert.equal(curves[1][0], 1)
  assert.ok(curves[0].every((gain, index) => Math.abs(gain ** 2 + curves[1][index] ** 2 - 1) < 1e-6))
})

test("frase instrumental propia del libro, dentro del compás, reproducible y sin acordes en bloque", () => {
  const renderer = new LiveReadingRenderer()
  const openings = new Set<string>()
  for (const bookId of ["123", "2", "7", "13", "33", "draft-ñ", "gutenberg:19"]) {
    const entry = { ...reading, bookId }
    const score = localReadingScore(entry)
    const source = compileMusicBrainScore(score)
    const first = arrangeReadingPhrase(score, source)
    assert.deepEqual(first, arrangeReadingPhrase(score, compileMusicBrainScore(score)))
    const region = first.plan.regions[0]
    const notes = first.timeline.events.filter(event => event.kind === "note")
    assert.equal(region.musicEndBeat - region.musicStartBeat, 32)
    assert.equal(region.progressionDegrees.length, 8)
    assert.ok(region.density <= .62 && region.maxPolyphony <= 6)
    assert.ok(notes.length >= 32 && notes.length <= 64)
    assert.ok(notes.every((note, i) => !i || notes[i - 1].beat <= note.beat))
    assert.equal(notes.filter(note => note.beat === 0).length, 1)
    for (const note of notes) {
      assert.ok(note.midi >= 36 && note.midi <= 88 && note.velocity > 0 && note.velocity < .3)
      assert.ok(note.beat >= region.musicStartBeat && note.durationBeats > 0
        && note.beat + note.durationBeats <= region.musicEndBeat)
      const active = notes.filter(n => n.beat <= note.beat && n.beat + n.durationBeats > note.beat)
      assert.ok(active.length <= region.maxPolyphony)
    }
    const opening = (e: typeof first) => e.timeline.events.flatMap(n =>
      n.kind === "note" && n.voice === "leitmotif" && n.beat < 4 ? [n.midi - score.rootMidi] : [])
    openings.add(JSON.stringify(opening(first)))
    const second = localReadingScore({ ...entry, chapterIndex: 2 })
    const next = arrangeReadingPhrase(second, compileMusicBrainScore(second))
    assert.deepEqual(opening(first), opening(next))
    assert.notDeepEqual(first.timeline.events, next.timeline.events)
    const scene = renderer.render(entry, null).recipe!
    assert.ok(scene.source.includes(READING_PHRASE_RULES))
    const directed = { ...entry, bookId: String(score.bookId) }
    assert.ok(!renderer.render(directed, score).recipe!.source.includes(READING_PHRASE_RULES))
    if (bookId !== directed.bookId) assert.deepEqual(renderer.render(entry, score).recipe, scene)
    assert.equal(scene.plan.events.length, notes.length)
    const reply = scene.plan.events.filter(event => event.trackId === "response")
    assert.ok(reply.length && reply.every(event => event.bar >= 5 && event.bar <= 7))
    assert.ok(scene.plan.events.some(event => event.trackId === "leitmotif" && event.bar === 8))
    assert.ok(!scene.source.includes("pedal=down"))
  }
  assert.ok(openings.size >= 3)
})

test("las repeticiones descansan por voces completas y vuelve el tema", () => {
  for (const role of ["harmony", "pulse", "melody"]) {
    assert.equal(readingCycleGain(role, 0), 1)
    assert.equal(readingCycleGain(role, 5), 1)
  }
  assert.equal(readingCycleGain("melody", 1), 0)
  assert.equal(readingCycleGain("pulse", 2), 0)
  assert.ok(readingCycleGain("melody", 2) > 0)
  for (let i = 0; i < 100; i++) assert.ok(readingCycleGain("harmony", i) > .7)
})
