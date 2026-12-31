import { test } from "node:test"
import assert from "node:assert/strict"
import { estimateOrderedReadingAttention, estimateReadingAttention } from "../shared/attention"

test("el cálculo rápido conserva el párrafo, el progreso y la confianza", () => {
  let seed = 18
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32
  for (const count of [0, 1, 2, 3, 12, 129, 1024]) {
    for (let pass = 0; pass < 120; pass++) {
      let top = 850 - random() * (1700 + count * 80)
      const paragraphs = Array.from({length: count}, (_, index) => {
        const box = { index, top, bottom: top + random() * 120 }
        top = box.bottom + random() * 40
        return box
      })
      const opts = { viewportHeight: 720, attentionBand: random(), scrollVelocity: random() * 4000 - 2000 }
      const expected = estimateReadingAttention({ ...opts, paragraphs })
      const actual = estimateOrderedReadingAttention({ ...opts, count, read: i => paragraphs[i] })
      assert.deepEqual(actual, expected)
    }
  }
  assert.equal(estimateOrderedReadingAttention({
    viewportHeight: 100, attentionBand: 0.5, count: 2, read: i => ({top: i * 60, bottom: i * 60 + 40}),
  }).paragraphIndex, 0)
})

test("saltos largos miden como máximo log2(n) redondeado más dos candidatos", () => {
  for (const count of [10_000, 100_000]) {
    let max = 0
    for (let target = 0; target < count; target++) {
      let reads = 0
      const result = estimateOrderedReadingAttention({
        viewportHeight: 1000, count,
        read(index) {
          reads++
          assert.ok(index >= 0 && index < count)
          const top = 410 + (index - target) * 32
          return { top, bottom: top + 20 }
        },
      })
      assert.equal(result.paragraphIndex, target)
      max = Math.max(max, reads)
    }
    console.log(`${count} párrafos, máximo de ${max} mediciones`)
    assert.ok(max <= Math.ceil(Math.log2(count + 1)) + 2)
  }
})
