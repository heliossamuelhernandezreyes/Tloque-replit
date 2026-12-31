// ── DETECTAR Y DIVIDIR CAPÍTULOS ─────────────────────────
export function detectChapters(
  text: string, language = "es", printedLines = false
): { title: string; content: string }[] {

  // A fixed-width edition can run up to 80 columns even after a short Roman
  // number. Match the label separately from its subtitle so the number of
  // digits never determines how much space the subtitle gets.
  const western = /^(cap[ií]tulo|capitolo|chapter|chapitre|canto|chant|parte?|libro|book|act[oe]?|scene|escena|jornada|kapitel)\s+([\p{L}\p{N}]+)(?=$|[^\p{L}\p{N}])/iu
  const numbered = /^(?:[ivxlcdm]{1,12}|\p{Nd}{1,6}(?:o|a|er|º|ª)?)$/iu
  const prose = /^(?:de|del|en|con|of|to|in|que|para|por|a|la|el|y|the|and|from|is|un|una|es|está|esté|como|se|le|las|los|al|no|era|me|lo|su)$/iu
  const chapterPatterns = [
    // Ruso, árabe, neerlandés, polaco, finés, sueco, latín y griego
    /^(ГЛАВА\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(الفصل\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(HOOFDSTUK\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(ROZDZIAŁ\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
    /^(LUKU\s+[\p{L}\p{N}]+[^\n]{0,60})$/imu,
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
    if (!title || title.length > 200) continue
    const label = western.exec(title)
    if (label && !numbered.test(label[2])) {
      // Written ordinals are valid. A line of running prose beginning with
      // "libro" or "parte" in the middle of a paragraph is not a heading.
      if (prose.test(label[2]) || (/^\p{Ll}/u.test(title) && index > 0 && lines[index-1].trim())) continue
      if (title.length > 80 && !/^[A-ZÁÉÍÓÚÑ]+$/u.test(label[1]) && !/^[.:–—-]/u.test(title.slice(label[0].length))) continue
    }
    const matches = !!label || (title.length <= 80 && chapterPatterns.some(pattern => pattern.test(title)))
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
    const end = starts[i + 1]?.index ?? lines.length
    let start = index + 1
    let displayTitle = title
    // Join short continuations in hard-wrapped print transcriptions only.
    // Require a break before the body, leave ambiguous lines in the body,
    // and never consume the sole paragraph or a following chapter.
    if (printedLines && title.length >= 60 && title.length <= 80 &&
      /^(?:cap[ií]tulo|chapter|chapitre|capitolo)\s+[\p{L}\p{N}]+[.:\-—–]\s+\S/iu.test(title) &&
      !/[.!?…:»”]$/u.test(title)) {
      const continuation: string[] = []
      let pos = start
      while (pos < end && continuation.length < 2 && lines[pos].trim()) {
        const line = lines[pos].trim()
        if (line.length > 80 || !/^\p{Ll}/u.test(line) || western.test(line)) break
        continuation.push(line)
        pos++
        if (line.length < 60) break
      }
      const combined = [title, ...continuation].join(" ")
      if (continuation.length && combined.length <= 200 && pos < end && !lines[pos].trim()) {
        let next = pos + 1
        while (next < end && !lines[next].trim()) next++
        if (next < end) { displayTitle = combined; start = pos }
      }
    }
    const content = lines.slice(start, end).join("\n").trim()
    // An empty heading is retained with the following section, not discarded.
    if (!content) {
      const next = starts[i + 1]
      if (next) next.title = title + " · " + next.title
      else chapters.push({ title, content: title })
    } else chapters.push({ title: displayTitle, content })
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
