import test from "node:test"
import assert from "node:assert/strict"
import { OfflineAudioContext as NodeOfflineAudioContext } from "node-web-audio-api"
import { LiveReadingRenderer, localReadingScore } from "../../shared/live-reading"
import { READING_KEY_CACHE_LIMIT, readingKeyResponse } from "../../client/src/audio/ReadingPiano"
import { scheduleReadingVoice } from "../../client/src/audio/ReadingEnsemble"
import { scheduleOrchestralSynthVoice } from "../../client/src/audio/OrchestralSynthVoice"
import { renderTloqueScoreWithNativeSamplePackToWav } from "../../client/src/audio/NativeSampleScoreExporter"
import type { AudioRenderAnalysis } from "../../client/src/audio/AudioRenderAnalysis"

Object.defineProperty(globalThis, "OfflineAudioContext", { value: NodeOfflineAudioContext, configurable: true })
const engine = new LiveReadingRenderer()
const reading = { bookId: "123", chapterIndex: 1, revision: 1 }
const piano = engine.render({ ...reading, palette: "piano" }, null).recipe!

test("el martillo y la cuerda pulsada producen ataques y colas distintos, el silencio es exacto", async () => {
  const rate = 44_100
  async function note(instrument: string, velocity: number) {
    const context = new OfflineAudioContext(2, rate * 4, rate)
    const count = scheduleOrchestralSynthVoice(context, context.destination, 0, {
      notes: [60], velocity, timeSeconds: 0.02, durationSeconds: 1.5,
    }, { ...piano.plan.tracks[0], instrument })
    assert.equal(count, velocity ? 1 : 0)
    return (await context.startRendering()).getChannelData(0)
  }
  const rms = (data: Float32Array, a: number, b: number) => {
    const part = data.subarray(Math.floor(a * rate), Math.floor(b * rate))
    return Math.sqrt(part.reduce((total, value) => total + value * value, 0) / part.length)
  }
  assert.ok((await note("piano.grand", 0)).every(x => x === 0))
  const hammer = await note("piano.grand", 0.4), harp = await note("strings.harp", 0.4)
  assert.deepEqual(hammer, await note("piano.grand", 0.4))
  for (const data of [hammer, harp]) {
    assert.ok(data.every(value => Number.isFinite(value) && Math.abs(value) < 1))
    assert.ok(rms(data, 0.03, 0.12) > rms(data, 1.1, 1.3) * 1.5)
    assert.ok(rms(data, 1.1, 1.3) > 0.001)
    assert.equal(rms(data, 3.4, 4), 0)
  }
  assert.ok(rms(harp, 1.7, 1.85) > 2 * rms(hammer, 1.7, 1.85))
})

test("el lector sintetiza en memoria con ataque, reposo y liberación reproducibles", async () => {
  const context = new OfflineAudioContext(2, 48_000, 48_000)
  const key = (note: number) => readingKeyResponse(context, "piano.grand", note)
  const low = key(40)
  assert.equal(low, key(40))
  for (let i = 1; i <= READING_KEY_CACHE_LIMIT; i++) key(40 + i)
  assert.notEqual(low, key(40))
  assert.deepEqual(low.getChannelData(0), key(40).getChannelData(0))
  async function note(instrument: string, velocity: number) {
    const ctx = new OfflineAudioContext(2, 3 * 44_100, 44_100)
    const count = scheduleReadingVoice(ctx, ctx.destination, 0, {
      notes: [62], velocity, timeSeconds: .1, durationSeconds: .72,
    }, { ...piano.plan.tracks[0], instrument }, [])
    assert.equal(count, velocity ? 1 : 0)
    return (await ctx.startRendering()).getChannelData(0)
  }
  assert.ok((await note("piano.grand", 0)).every(x => x === 0))
  for (const instrument of ["piano.grand", "strings.harp", "strings.cello", "strings.violin", "woodwinds.flute"]) {
    const data = await note(instrument, .3)
    assert.ok(data.every(v => Number.isFinite(v) && Math.abs(v) < 1))
    assert.ok(data.subarray(0, 4_400).every(x => x === 0))
    assert.ok(data.subarray(10_000, 35_000).some(x => Math.abs(x) > .005))
    assert.ok(data.subarray(120_000).every(x => x === 0))
    assert.deepEqual(data, await note(instrument, .3))
  }
})

for (const directed of [true, false]) {
  test(`cuatro paletas, ${directed ? "partitura existente" : "frase del lector"} a 48 kHz, niveles comparables y sin recorte`, async t => {
    const score = directed ? localReadingScore({ ...reading, palette: "scene" }) : null
    if (score) score.regions[0].endParagraph = 1
    const levels: number[] = []
    for (const palette of ["piano", "strings", "woodwinds", "scene"] as const) {
      const recipe = engine.render({ ...reading, palette }, score).recipe!
      let result: AudioRenderAnalysis | undefined
      await renderTloqueScoreWithNativeSamplePackToWav(recipe, "", {
        quality: "studio", liveReading: true, onAnalysis: analysis => { result = analysis },
      })
      assert.ok(result)
      assert.equal(result.sampleRate, 48_000)
      assert.equal(result.channelCount, 2)
      assert.equal(result.clippedSampleCount, 0)
      assert.ok(result.integratedLufs > -32 && result.integratedLufs < -13)
      assert.ok(result.truePeak4xDbtp < -1)
      levels.push(result.integratedLufs)
      t.diagnostic(`${palette}  ${result.integratedLufs.toFixed(2)} LUFS  ${result.truePeak4xDbtp.toFixed(2)} dBTP`)
    }
    assert.ok(Math.max(...levels) - Math.min(...levels) < 3)
  })
}
