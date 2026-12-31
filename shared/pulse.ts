import { editionKey, lastReadingPath, loadMarks, resumeStatus, type ReadingEdition } from "./reading-place"

type Local = Pick<Storage, "getItem" | "setItem">
type PulseStore = Local & { keys(): string[] }
type Work = ReadingEdition & { title?: string; genre?: string; author?: string; isClassic?: boolean; chapterCount?: number; chapters?: unknown[]; status?: string }
const recentKey = "reading_recent_v20"
const activityKey = "reading_days_v20"
const validId = (id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0 || typeof id === "string" && /^[\w-]{1,90}$/.test(id)
function list(store: Local, key: string): any[] {
  try { const value = JSON.parse(store.getItem(key) || "[]"); return Array.isArray(value) ? value : [] }
  catch { return [] }
}
const quotes = (s: unknown, size: number) => typeof s === "string" ? s.slice(0, size) : ""
function summary(book: Work, count?: number) {
  const n = count ?? book.chapterCount ?? book.chapters?.length
  return { id: String(book.id), title: quotes(book.title, 200), author: quotes(book.author, 160), genre: quotes(book.genre, 60),
    chapterCount: Number.isSafeInteger(n) && n! > 0 ? n! : 0, isClassic: !!book.isClassic, status: quotes(book.status, 12),
    revision: Number.isSafeInteger(book.revision) ? book.revision : null,
    acquiredEditionId: validId(book.acquiredEditionId) ? book.acquiredEditionId : null }
}
const validWork = (v: any): v is Work => v && typeof v === "object" && validId(v.id)
function dates(now: Date) {
  return Array.from({ length: 7 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i, 12))
}
function streak(store: Local) {
  try {
    const s = JSON.parse(store.getItem("novareads_streak") || "{}")
    if (Number.isSafeInteger(s?.days) && s.days > 0 && typeof s.lastDate === "string") return s
  } catch { /* a stale cache must not break the panel */ }
  return { days: 0, lastDate: "" }
}

// Called from an actual reading session only. Never store a chapter, cover, or selection.
export function registerReading(store: Local, book: Work, count: number, now = new Date()) {
  if (!validWork(book) || !Number.isSafeInteger(count) || count < 1) return null
  const week = dates(now).map(d => d.toDateString())
  const today = week[6], previous = streak(store)
  const days = previous.lastDate === today ? previous.days : previous.lastDate === week[5] ? previous.days + 1 : 1
  if (previous.lastDate !== today) store.setItem("novareads_streak", JSON.stringify({ days, lastDate: today }))
  try {
    const seen = new Set(list(store, activityKey))
    if (!seen.has(today)) store.setItem(activityKey, JSON.stringify(week.filter(day => day === today || seen.has(day))))
    const recent = list(store, recentKey).filter(validWork).filter(x => String(x.id) !== String(book.id))
    store.setItem(recentKey, JSON.stringify([summary(book, count), ...recent.slice(0, 31).map(x => summary(x))]))
  } catch { /* recent activity is optional, preserve core progress even on quota failure */ }
  return previous.lastDate === today ? null : { days, lastDate: today }
}

export function pulseSnapshot(store: PulseStore, catalog: Work[] = [], own: Work[] = [], now = new Date()) {
  const last = lastReadingPath(store)
  const lastId = last?.split("/")[2]
  const week = dates(now), activeDays = new Set(list(store, activityKey))
  const previous = streak(store)
  const days = week.slice(-2).some(d => previous.lastDate === d.toDateString()) ? previous.days : 0
  const saved = list(store, "novareads_saved").filter(validWork)
  const mine = new Map<string, ReturnType<typeof summary>>()
  for (const book of [...list(store, "novareads_authored"), ...list(store, "novareads_drafts"), ...own]) {
    if (validWork(book) && !book.isClassic) mine.set(String(book.id), summary(book))
  }
  const lookup = new Map<string, ReturnType<typeof summary>>()
  const recent = list(store, recentKey).filter(validWork)
  for (const book of [...catalog, ...saved, ...mine.values(), ...recent]) {
    if (validWork(book)) lookup.set(String(book.id), summary(book))
  }
  const ids = new Set<string>([...(lastId ? [lastId] : []), ...recent.map(x => String(x.id))])
  for (const key of store.keys()) {
    const match = /^reading_(?:updated|chapter|completed)_([\w-]{1,90})$/.exec(key)
    if (match && (!key.startsWith("reading_completed_") || store.getItem(key) === "true")) ids.add(match[1])
  }
  const genres = new Map<string, number>()
  let finished = 0
  const readings = [...ids].map(id => {
    const b = lookup.get(id) ?? summary({ id })
    const ch = Number(store.getItem("reading_chapter_" + id) ?? (id === lastId ? Number(last?.split("/")[3]) - 1 : 0))
    const count = b.chapterCount || Math.max(1, Number.isSafeInteger(ch) ? ch + 1 : 1)
    const status = resumeStatus(store, b, count)
    if (status.completed) finished++
    if (b.genre && b.genre !== "todos") genres.set(b.genre, (genres.get(b.genre) ?? 0) + 1)
    const markCount = loadMarks(store, editionKey(b), count).length
    const path = id === lastId ? last! : "/read/" + id + "/" + (status.chapter + 1)
    return { ...b, path, chapter: Number(path.split("/")[3]), completed: status.completed,
      percent: b.chapterCount ? status.percent : null, markCount }
  })
  const favorite = [...genres.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const suggestions = catalog.filter(validWork).filter(b => !ids.has(String(b.id)) && !mine.has(String(b.id)) &&
    (!b.status || b.status === "published")).sort((a, b) => Number(b.genre === favorite) - Number(a.genre === favorite))
  const drafts = [...mine.values()].filter(b => b.status === "draft" || !b.status)
  return { last, days, readings, finished, favorite, suggestions: suggestions.slice(0, 3), drafts,
    week: week.map(date => ({ date, active: activeDays.has(date.toDateString()) })),
    saved: new Set(saved.map(b => String(b.id))).size,
    published: [...mine.values()].filter(b => b.status === "published").length }
}
