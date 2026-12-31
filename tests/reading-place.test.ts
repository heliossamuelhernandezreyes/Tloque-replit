import test from "node:test"
import assert from "node:assert/strict"
import {
  chapterMatches, chapterPercent, editionKey, estimateMinutes, lastReadingPath, loadMarks, loadPlace, locateParagraph, MAX_MARKS,
  resumeStatus, samePlace, saveMarks, savePlace, startOf,
} from "../shared/reading-place"

function storage() {
  const map = new Map<string, string>()
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) } }
}
const book = { id: 23, revision: 3 }
const key = editionKey(book)
const point = { chapter: 0, paragraph: 30, fraction: .35, progress: .25 }

test("la ficha del primer capítulo y el último libro del orbe son independientes", () => {
  const db = storage()
  db.setItem("lastReading", "/read/91/5")
  db.setItem("reading_chapter_23", "0")
  assert.equal(savePlace(db, key, point), true)
  assert.deepEqual(resumeStatus(db, book, 2), { chapter: 0, started: true, percent: 13, completed: false })
  assert.equal(lastReadingPath(db), "/read/91/5")
  assert.equal(resumeStatus(db, { id: 91 }, 2).started, false)
  db.setItem("reading_chapter_23", "1")
  assert.equal(resumeStatus(db, book, 2).percent, 50)
  db.setItem("reading_completed_23", "true")
  assert.equal(resumeStatus(db, book, 2).percent, 100)
})

test("un marcador no conserva texto y no pasa a otra edición, revisión ni cuenta", () => {
  const a = storage(), b = storage()
  const marked = { ...point, text: "TEXTO PRIVADO" }
  assert.ok(saveMarks(a, key, [marked]))
  assert.ok(savePlace(a, key, marked))
  assert.deepEqual(loadMarks(a, key, 2), [point])
  assert.ok([...a.map.values()].every(value => !value.includes(marked.text)))
  for (const other of [{ ...book, id: 24 }, { ...book, revision: 4 }, { ...book, acquiredEditionId: 4 }]) {
    assert.deepEqual(loadMarks(a, editionKey(other), 2), [])
    assert.equal(loadPlace(a, editionKey(other), 2), null)
  }
  assert.deepEqual(loadMarks(b, key, 2), [])
  assert.ok(!saveMarks(a, key, Array(MAX_MARKS + 1).fill(point)))
  assert.deepEqual(loadMarks(a, key, 2), [point])
  assert.equal(saveMarks(a, key, []), true)
  assert.deepEqual(loadMarks(a, key, 2), [])
})

test("posiciones corruptas, cuota agotada y capítulos recortados se manejan sin perder el libro", () => {
  const db = storage()
  db.setItem("marks:" + key, "{")
  db.setItem("place:" + key, "null")
  assert.deepEqual(loadMarks(db, key, 3), [])
  assert.equal(loadPlace(db, key, 3), null)
  db.setItem("reading_chapter_23", "999")
  assert.equal(resumeStatus(db, book, 3).chapter, 2)
  for (const invalid of [NaN, -1, 1.5, Infinity]) {
    assert.equal(savePlace(db, key, { ...point, paragraph: invalid }), false)
  }
  assert.ok(savePlace(db, key, startOf(4)))
  assert.equal(loadPlace(db, key, 2), null)
  const full = { ...db, setItem() { throw Error("quota") } }
  assert.equal(savePlace(full, key, point), false)
  assert.equal(saveMarks(full, key, [point]), false)
})

test("el marcador y el pie usan el mismo porcentaje y nunca adelantan el final", () => {
  assert.equal(chapterPercent(0.578), 57)
  assert.equal(chapterPercent(0.999), 99)
  assert.equal(chapterPercent(1), 100)
  assert.equal(chapterPercent(NaN), 0)
})

test("la posición se conserva por fracción de párrafo al cambiar de tamaño", () => {
  let reads = 0
  const result = locateParagraph(100_000, i => {
    reads++
    return { top: 400 * i, bottom: 400 * i + 350 }
  }, 400 * 63_509 + 175)
  assert.deepEqual(result, { paragraph: 63_509, fraction: .5 })
  assert.ok(reads <= 18)
  const resized = locateParagraph(100_000, i => ({ top: i * 750, bottom: i * 750 + 700 }), 750 * 63_509 + 350)
  assert.deepEqual(resized, result)
  assert.deepEqual(locateParagraph(2, i => ({ top: 80 * i, bottom: 80 * i + 60 }), 65), { paragraph: 1, fraction: 0 })
  assert.ok(samePlace(point, { ...point, fraction: .36 }))
  assert.ok(!samePlace(point, { ...point, paragraph: 31 }))
})

test("última lectura solo admite rutas internas válidas", () => {
  const db = storage()
  for (const route of ["/", "/book/12", "/read/../2", "/read/1/0", "https://fixture.invalid/", "/read/1/2?src=other"]) {
    db.setItem("lastReading", route)
    assert.equal(lastReadingPath(db), null)
  }
  db.setItem("lastReading", "/read/draft-532_2/5")
  assert.equal(lastReadingPath(db), "/read/draft-532_2/5")
})

test("el índice admite tildes, números exactos y tiempos de lectura estimados", () => {
  assert.ok(chapterMatches("La última noche", 3, " ULTIMA "))
  assert.ok(chapterMatches("Inicio", 3, "4"))
  assert.ok(!chapterMatches("14", 13, "4"))
  assert.equal(estimateMinutes("Una frase"), 1)
  assert.equal(estimateMinutes("palabra ".repeat(201)), 2)
  assert.equal(estimateMinutes("本".repeat(401)), 3)
})
