// ── DETECTAR Y DIVIDIR CAPÍTULOS ─────────────────────────
export function detectChapters(
  text: string, language = "es"
): { title: string; content: string }[] {

  const chapterPatterns = [
    // Written numbers and unaccented headings also occur in older editions.
    /^(?:cap[ií]tulo|capitolo|chapter|chapitre|canto|chant|parte?|libro|book|act[oe]?|scene|escena|jornada)\s+[\p{L}\p{N}]+[^\n]{0,60}$/iu,
    // Español
    /^(CAPÍTULO\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Capítulo\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(CANTO\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Canto\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(PARTE\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Parte\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(LIBRO\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Libro\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(ACTO\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Acto\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(ESCENA\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Escena\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(JORNADA\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    // Inglés
    /^(CHAPTER\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Chapter\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(BOOK\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Book\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(PART\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Part\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(ACT\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(SCENE\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    // Francés
    /^(CHAPITRE\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Chapitre\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(CHANT\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(ACTE\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    // Alemán
    /^(KAPITEL\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Kapitel\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    // Italiano / Portugués
    /^(CAPITOLO\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    /^(Capitolo\s+[IVXLCDM\d]+[^\n]{0,60})$/m,
    // Ruso, árabe, neerlandés, polaco, finés, sueco, latín y griego
    /^(ГЛАВА\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(الفصل\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(HOOFDSTUK\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(ROZDZIAŁ\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(LUKU\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(KAPITEL\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(CAPUT\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(ΚΕΦΑΛΑΙΟ\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    // Japonés y chino: 第1章, 第一章, 第1节
    /^(第\s*[一二三四五六七八九十百千\d０-９]+\s*[章节節回][^\n]{0,60})$/mu,
    // Numerales
    /^([IVXLCDM]{1,6}\.?\s*)$/m,
    /^([IVXLCDM]{1,6}\s*[-–—]\s*[^\n]{2,50})$/m,
    /^(\d{1,3}\.\s{1,3}[^\n]{3,60})$/m,
    /^(\d{1,3}\s*[-–—]\s*[^\n]{2,50})$/m,
  ]

  const lines = text.split("\n")
  const starts: { index: number; title: string }[] = []
  // Leave capacity for opening pages and oversized sections in the editor's 500-slot schema.
  for (let index = 0; index < lines.length && starts.length < 960; index++) {
    const title = lines[index].trim()
    if (!title || title.length > 80) continue
    // Avoid splitting ordinary sentences such as "Parte de la casa..."
    if (/^(?:parte|libro|cap[ií]tulo|canto|book|part|chapter)\s+(?:de|del|en|con|of|to|in|que|para|por|a|la|el|y|the)\b/iu.test(title)) continue
    const matches = chapterPatterns.some(pattern => pattern.test(title))
    // Isolated numerals can also be dialogue or table entries. Require space.
    const bareNumber = /^[IVXLCDM\d]+\.?$/.test(title)
    if (matches && (!bareNumber || (index === 0 || !lines[index - 1].trim())
      && (index + 1 === lines.length || !lines[index + 1].trim()))) {
      starts.push({ index, title })
    }
  }

  // A printed table of contents often repeats the first two chapter labels.
  // Keep the whole table in the opening pages instead of manufacturing empty chapters.
  if (starts.length >= 4) {
    const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    const label = (s: string) => normalize(s).replace(/(?:\.{2,}|\s{2,}|\t+)\s*\d+\s*$/, "").replace(/[.:\s]+$/, "")
    const heading = /^(?:indice(?: general)?|tabla de (?:contenidos|materias)|sumario|(?:table of )?contents|sommaire|inhaltsverzeichnis|contenuto|sommario|sumario geral)[.:\s]*$/i
    const cue = lines.slice(0, starts[0].index).slice(-30).some(s => heading.test(normalize(s.trim())))
    const first = label(starts[0].title), second = label(starts[1].title)
    if (first !== second) {
      for (let i = 2; i + 1 < starts.length; i++) {
        if (label(starts[i].title) !== first || label(starts[i + 1].title) !== second) continue
        const entries = lines.slice(starts[0].index, starts[i].index)
        const dense = entries.filter(line => line.trim()).length <= i * (cue ? 3 : 1)
        if (dense && (cue || i >= 3)) starts.splice(0, i)
        break
      }
    }
  }
  // The remainder stays in the final section. Keep space for the prefix and long chapters.
  starts.length = Math.min(480, starts.length)

  const labels: Record<string, [string, string]> = {
    es: ["Texto completo", "Páginas iniciales"], en: ["Full text", "Opening pages"],
    fr: ["Texte intégral", "Pages liminaires"], de: ["Volltext", "Anfangsseiten"],
    it: ["Testo completo", "Pagine iniziali"], pt: ["Texto completo", "Páginas iniciais"],
    ja: ["全文", "冒頭"], zh: ["全文", "开篇"], ar: ["النص الكامل", "الصفحات الأولى"],
    ru: ["Полный текст", "Начальные страницы"], nl: ["Volledige tekst", "Beginpagina’s"],
    pl: ["Pełny tekst", "Strony początkowe"], fi: ["Koko teksti", "Alkusivut"],
    sv: ["Hela texten", "Inledande sidor"], la: ["Textus integer", "Paginae initiales"],
    el: ["Πλήρες κείμενο", "Αρχικές σελίδες"],
  }
  const [fullText, opening] = labels[language] || labels.en
  if (starts.length < 2) return [{ title: fullText, content: text }]
  const chapters: { title: string; content: string }[] = []
  const prefix = lines.slice(0, starts[0].index).join("\n").trim()
  if (prefix) chapters.push({ title: opening, content: prefix })
  for (let i = 0; i < starts.length; i++) {
    const { index, title } = starts[i]
    const content = lines.slice(index + 1, starts[i + 1]?.index ?? lines.length).join("\n").trim()
    // An empty heading is retained with the following section, not discarded.
    if (!content) {
      const next = starts[i + 1]
      if (next) next.title = title + " · " + next.title
      else chapters.push({ title, content: title })
    } else chapters.push({ title, content })
  }
  return chapters.length ? chapters : [{ title: fullText, content: text }]
}

export function fitGutenbergChapters(chapters: { title: string; content: string }[]) {
  const output: { title: string; content: string }[] = []
  for (const chapter of chapters) {
    // Keep long sequences of index headings in the text, rather than truncating them.
    const preserveHeading = chapter.title.length > 200 || chapter.title.length > 180 && chapter.content.length > 2_000_000
    let content = preserveHeading ? chapter.title + "\n\n" + chapter.content : chapter.content
    const title = chapter.title.slice(0, 200)
    let part = 1
    while (content.length > 2_000_000) {
      const paragraph = content.lastIndexOf("\n\n", 1_900_000)
      let end = paragraph > 950_000 ? paragraph : 1_900_000
      if (/[\uD800-\uDBFF]/.test(content[end - 1])) end--
      output.push({ title: `${title.slice(0, 180)} · ${part++}`, content: content.slice(0, end) })
      content = content.slice(end)
    }
    output.push({ title: part > 1 ? `${title.slice(0, 180)} · ${part}` : title, content })
  }
  return output
}
