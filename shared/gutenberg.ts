// Shared catalogue contract; no server code or validation bundle in the reader.
export const GUTENBERG_LANGUAGES = [
  ["es", "Español"], ["en", "English"], ["fr", "Français"], ["de", "Deutsch"],
  ["it", "Italiano"], ["pt", "Português"], ["ru", "Русский"], ["ja", "日本語"],
  ["zh", "中文"], ["ar", "العربية"], ["nl", "Nederlands"], ["pl", "Polski"],
  ["fi", "Suomi"], ["sv", "Svenska"], ["la", "Latina"], ["el", "Ελληνικά"],
] as const

export const GUTENBERG_TOPICS = ["", "fiction", "adventure", "mystery", "fantasy", "poetry", "philosophy", "children"] as const
export const GUTENBERG_SAMPLE_LENGTH = 4_000
export type GutenbergTopic = typeof GUTENBERG_TOPICS[number]
export type GutenbergSort = "popular" | "descending" | "ascending"
export type GutenbergPerson = { name: string; birth_year: number | null; death_year: number | null }
export interface GutenbergBook {
  id: number
  title: string
  authors: GutenbergPerson[]
  translators?: GutenbergPerson[]
  languages: string[]
  subjects: string[]
  bookshelves?: string[]
  summaries?: string[]
  formats: Record<string, string>
  download_count: number
  copyright?: boolean | null
  media_type?: string
  requestedLanguage?: string
  languageMatch?: "exact" | "multilingual" | "alternative"
  coverUrl?: string
  existingBookId?: number | null
  alreadyImported?: boolean
  existingStatus?: string
}
export interface GutenbergCatalogPage {
  catalogSource?: "official-csv"
  verificationIncomplete?: boolean
  flexible?: boolean
  count: number
  page: number
  nextPage: number | null
  previousPage: number | null
  results: GutenbergBook[]
  query: string
  language: string
  sort: GutenbergSort
  topic: GutenbergTopic
  cacheStatus?: "fresh" | "stale"
  fetchedAt?: number
}
export interface ProcessedGutenbergBook {
  gutenbergId: number
  title: string
  author: string
  authors: GutenbergPerson[]
  synopsis: string
  synopsisSource: "gutendex" | "metadata"
  synopsisLanguage: string | null
  coverUrl: string
  originalLanguage: string
  languages: string[]
  translators: string[]
  publicationYear: number | null
  chapters: { title: string; content: string }[]
  detectedGenre: string
  wordCount: number
  readingMinutes: number
  chapterStrategy: "headings" | "full-text"
  type: "book" | "story"
  sourceUrl: string
}
export type GutenbergPreview = ProcessedGutenbergBook & {
  textBytes?: number
  chapterCount: number
  previewText: string
  existingBookId?: number | null
  alreadyImported?: boolean
  existingStatus?: string
}

export function gutenbergIdFromQuery(query: string): number | null {
  const text = query.trim()
  const numeric = text.match(/^#?(\d{1,9})$/)
  if (numeric) return Number(numeric[1]) || null
  try {
    const url = new URL(text)
    if (url.protocol !== "https:" || !["gutenberg.org", "www.gutenberg.org"].includes(url.hostname)
      || url.username || url.password || url.port) return null
    const edition = url.pathname.match(/^\/ebooks\/(\d{1,9})(?:\/?|\.txt(?:\.utf-8)?)$/)
    if (edition) return Number(edition[1]) || null
    const file = url.pathname.match(/^\/cache\/epub\/(\d{1,9})\/pg(\d{1,9})\.txt$/)
      || url.pathname.match(/^\/files\/(\d{1,9})\/(\d{1,9})(?:-[08])?\.txt$/)
    return file && file[1] === file[2] ? Number(file[1]) || null : null
  } catch { return null }
}

export function gutenbergLanguageName(code: string): string {
  return GUTENBERG_LANGUAGES.find(([value]) => value === code)?.[1] || code.toUpperCase()
}

export function gutenbergAuthorName(name: string): string {
  return name.split(",").map(part => part.trim()).filter(Boolean).reverse().join(" ")
}

export function gutenbergAuthorKey(name: string): string {
  return gutenbergAuthorName(name).normalize("NFC").toLowerCase().replace(/\s+/g, " ")
}
