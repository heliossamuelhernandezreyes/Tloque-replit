export type Section = { title: string; content: string }
type Manuscript = { title: string; synopsis: string; chapters: Section[] }
export const MAX_SECTIONS = 500
export const MAX_TEXT = 2_000_000

export function sectionStats(text: string) {
  const tokens = (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)
  let words = 0
  while (tokens.test(text)) words++
  return { words, invalid: text.length > MAX_TEXT, empty: words === 0, damaged: text.includes("\uFFFD") }
}

export function reviewManuscript(form: Manuscript, stats = form.chapters.map(c => sectionStats(c.content))) {
  const errors: { section?: number; label: string }[] = []
  const warnings: { section?: number; label: string }[] = []
  if (!form.title.trim() || form.title.trim().length > 200) errors.push({ label: "Escribe un título de hasta 200 caracteres." })
  if (!form.synopsis.trim() || form.synopsis.length > 8000) errors.push({ label: "Escribe una sinopsis de hasta 8,000 caracteres." })
  if (!form.chapters.length || form.chapters.length > MAX_SECTIONS) errors.push({ label: "La obra debe tener de 1 a 500 capítulos." })
  if (stats.every(ch => ch.empty)) errors.push({ section: 0, label: "Escribe el texto de la obra." })
  const names = new Set<string>()
  let words = 0
  for (let i = 0; i < stats.length; i++) {
    const stat = stats[i], title = form.chapters[i].title.trim()
    const key = title.toLowerCase().replace(/\s+/g, " ")
    words += stat.words
    if (stat.invalid) errors.push({ section: i, label: "El texto supera dos millones de caracteres. Divide este capítulo." })
    if (title.length > 200) errors.push({ section: i, label: "Acorta el título a 200 caracteres." })
    if (stat.empty) warnings.push({ section: i, label: "Capítulo vacío." })
    if (stat.damaged) warnings.push({ section: i, label: "Hay caracteres ilegibles (�). Revisa la codificación." })
    if (form.chapters.length > 1 && !title) warnings.push({ section: i, label: "Falta el título del capítulo." })
    if (key && names.has(key)) warnings.push({ section: i, label: "Hay otro capítulo con el mismo título." })
    names.add(key)
  }
  return { errors, warnings, words, minutes: Math.ceil(words / 200) }
}

export function moveSection(chapters: Section[], index: number, destination: number): Section[] {
  if (!Number.isInteger(index) || !Number.isInteger(destination) || !chapters[index] || !chapters[destination] || index === destination) return chapters
  const next = chapters.slice()
  next.splice(destination, 0, ...next.splice(index, 1))
  return next
}

export function splitSection(chapters: Section[], index: number, offset: number) {
  if (chapters.length >= MAX_SECTIONS || !chapters[index] || !Number.isSafeInteger(offset)) return chapters
  const { title, content } = chapters[index]
  if (offset <= 0 || offset >= content.length || /[\uD800-\uDBFF]/.test(content[offset-1])) return chapters
  const before = content.slice(0, offset), after = content.slice(offset)
  if (!before.trim() || !after.trim()) return chapters
  return [...chapters.slice(0, index), { title, content: before }, { title: "Capítulo " + (index + 2), content: after }, ...chapters.slice(index+1)]
}

export function joinSections(chapters: Section[], index: number) {
  if (!chapters[index] || !chapters[index+1]) return chapters
  const current = chapters[index], next = chapters[index+1]
  const content = [current.content, next.title, next.content].filter(Boolean).join("\n\n")
  if (content.length > MAX_TEXT) return chapters
  return [...chapters.slice(0, index), {title: current.title, content}, ...chapters.slice(index+2)]
}
