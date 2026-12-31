// The account-scoped store only needs coordinates. Never persist quotes or text.
export interface ReadingPlace {
  chapter: number
  paragraph: number
  fraction: number
  progress: number
}

export interface ReadingEdition {
  id: number | string
  revision?: number | null
  acquiredEditionId?: number | string | null
}

type Store = Pick<Storage, "getItem" | "setItem">
export const MAX_MARKS = 64
export const startOf = (chapter: number): ReadingPlace => ({ chapter, paragraph: 0, fraction: 0, progress: 0 })
export const unit = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
export const chapterPercent = (progress: number) => Math.floor(unit(progress) * 100)
const index = (i: unknown): i is number => Number.isSafeInteger(i) && Number(i) >= 0

export function editionKey(book: ReadingEdition) {
  return "v19:" + JSON.stringify([String(book.id), String(book.acquiredEditionId ?? ""), book.revision ?? null])
}

function decode(value: unknown, count: number): ReadingPlace | null {
  if (!value || typeof value !== "object") return null
  const { chapter, paragraph, fraction, progress } = value as ReadingPlace
  if (!index(chapter) || chapter >= count || !index(paragraph)
    || !Number.isFinite(fraction) || !Number.isFinite(progress)) return null
  return { chapter, paragraph, fraction: unit(fraction), progress: unit(progress) }
}

function read(store: Store, key: string) {
  try { return JSON.parse(store.getItem(key) ?? "null") } catch { return null }
}

export function loadPlace(store: Store, key: string, count: number) {
  return decode(read(store, "place:" + key), count)
}

export function loadMarks(store: Store, key: string, count: number) {
  const values = read(store, "marks:" + key)
  if (!Array.isArray(values)) return []
  return values.slice(0, MAX_MARKS).map(v => decode(v, count)).filter((p): p is ReadingPlace => p !== null)
}

export function savePlace(store: Store, key: string, point: ReadingPlace) {
  const clean = decode(point, Number.MAX_SAFE_INTEGER)
  if (!clean) return false
  try { store.setItem("place:" + key, JSON.stringify(clean)); return true } catch { return false }
}

export function saveMarks(store: Store, key: string, marks: ReadingPlace[]) {
  const clean = marks.map(point => decode(point, Number.MAX_SAFE_INTEGER))
  if (clean.length > MAX_MARKS || clean.includes(null)) return false
  try { store.setItem("marks:" + key, JSON.stringify(clean)); return true } catch { return false }
}

export function samePlace(a: ReadingPlace, b: ReadingPlace) {
  return a.chapter === b.chapter && a.paragraph === b.paragraph && Math.abs(a.fraction - b.fraction) < 0.035
}

export function resumeStatus(store: Store, book: ReadingEdition, count: number) {
  const legacy = Number(store.getItem("reading_chapter_" + book.id))
  const chapter = index(legacy) ? Math.min(legacy, Math.max(0, count - 1)) : 0
  const saved = loadPlace(store, editionKey(book), count)
  const fraction = saved?.chapter === chapter ? saved.progress : 0
  const completed = store.getItem("reading_completed_" + book.id) === "true"
  const started = chapter > 0 || fraction > 0
  const percent = completed ? 100 : count && started ? Math.max(1, Math.min(99, Math.round((chapter + fraction) * 100 / count))) : 0
  return { chapter, started, percent, completed }
}

// First paragraph whose bottom reaches the reading line. Gaps snap forward.
// Keep the fractional offset so a long paragraph can span several screens.
export function locateParagraph(count: number, readBox: (i: number) => { top: number; bottom: number }, line: number) {
  if (count <= 0) return { paragraph: 0, fraction: 0 }
  let lo = 0, hi = count - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (readBox(mid).bottom < line) lo = mid + 1
    else hi = mid
  }
  const box = readBox(lo)
  return { paragraph: lo, fraction: unit((line - box.top) / Math.max(1, box.bottom - box.top)) }
}

export function estimateMinutes(text: string) {
  // Count runs without allocating a second array of every word in a long chapter.
  const tokens = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu
  let n = 0
  while (tokens.test(text)) n++
  return Math.max(1, Math.ceil(n / 200))
}

export function chapterMatches(title: string, i: number, query: string) {
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  const q = query.trim()
  return /^\d+$/.test(q) ? i + 1 === Number(q) : fold(title).includes(fold(q))
}

// lastReading is independent of opening a synopsis or selecting a catalogue card.
export function lastReadingPath(store: Pick<Storage, "getItem">) {
  try {
    const path = store.getItem("lastReading") ?? ""
    const match = /^\/read\/([\w-]+)\/([1-9]\d*)$/.exec(path)
    return match && Number.isSafeInteger(Number(match[2])) ? path : null
  } catch { return null }
}
