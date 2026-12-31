import { registerReading } from "@shared/pulse"
import { useReadingPlace } from "@/hooks/use-reading-place"
import { columnWidth, readerAccent, readerCopy, readerType } from "@/lib/reader-design"
import { estimateMinutes, resumeStatus } from "@shared/reading-place"
import { narrativeParagraphsFor } from "@shared/narrative-reader"
import { useSettings, READING_MODE_BG, READING_MODE_TEXT, READING_MODE_HEADER_BG } from "@/context/SettingsContext"
import ReadingSettings from "./ReadingSettings"
import ReaderTools from "./ReaderTools"
import { useEffect, useMemo, useState } from "react"
import { accountContext, accountStorage } from "@/lib/account-context"
import { getOfflineContent } from "@/lib/offline"

// Deliberately self-contained: cached identity grants access only to local
// downloads, never administrative capabilities or authenticated API calls.
export default function OfflineLibrary({ onRetry }: { onRetry: () => void }) {
  const [available, setAvailable] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [book, setBook] = useState<any>(null)
  useEffect(() => {
    let active = true
    const id = accountContext.requireId()
    void (async () => {
      let saved: any[] = []
      try { saved = JSON.parse(accountStorage.getItem("novareads_saved") || "[]") } catch { /* no downloads */ }
      if (!Array.isArray(saved)) saved = []
      const loaded = await Promise.all(saved.map(async item => {
        const content = await getOfflineContent(item.id)
        return content ? { ...item, ...content.metadata, ...content, id: item.id } : null
      }))
      accountContext.assertCurrent(id)
      if (active) { setAvailable(loaded.filter(Boolean)); setLoading(false) }
    })().catch(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  if (book) return <OfflineReader key={book.id} book={book} onClose={() => setBook(null)} />
  return <main className="min-h-screen bg-[#0c0d10] px-6 py-8 text-zinc-200">
    <div className="mx-auto max-w-2xl">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <p className="text-sm text-amber-200">Biblioteca sin conexión · solo este dispositivo</p>
        <button className="min-h-11 rounded-full border border-white/20 px-4" onClick={onRetry}>Reconectar</button>
      </header>
        <h1 className="mb-6 font-serif text-3xl">Tus libros descargados</h1>
        {loading ? <p role="status">Abriendo descargas…</p> : !available.length ? <p>No hay libros descargados en esta cuenta y dispositivo. Reconecta para guardar uno.</p> : <ul className="space-y-3">{available.map(item => <li key={item.id}><button className="w-full rounded-2xl border border-white/15 p-5 text-left" onClick={() => setBook(item)}><strong className="block">{item.title}</strong><span className="text-sm text-zinc-400">{item.author}</span></button></li>)}</ul>}
    </div>
  </main>
}

function OfflineReader({ book, onClose }: { book: any; onClose: () => void }) {
  const { settings, t } = useSettings()
  const copy = readerCopy(settings.language)
  const [options, setOptions] = useState(false)
  const chapters = useMemo(() => book.chapters?.length ? book.chapters : [{ title: book.title, content: book.content || "" }], [book])
  const [chapter, turn] = useState(() => resumeStatus(accountStorage, book, chapters.length).chapter)
  const [finished, setFinished] = useState(() => accountStorage.getItem(`reading_completed_${book.id}`) === "true")
  const active = chapters[chapter]
  const text = String(active.content || "")
  const minutes = useMemo(() => estimateMinutes(text), [text])
  const paragraphs = useMemo(() => narrativeParagraphsFor(text).map((p, i) => <p key={i} data-tloque-paragraph={i}>{p}</p>), [text])
  const reader = useReadingPlace(book, chapter, chapters.length, turn, minutes)
  const { setNotice } = reader
  const ink = READING_MODE_TEXT[settings.readingMode]
  const bar = READING_MODE_HEADER_BG[settings.readingMode]
  const accent = readerAccent(settings.readingMode)

  useEffect(() => {
    try {
      const maxKey = `reading_maxchapter_${book.id}`
      const previous = Number(accountStorage.getItem(maxKey))
      accountStorage.setItem(`reading_chapter_${book.id}`, String(chapter))
      accountStorage.setItem(maxKey, String(Math.min(chapters.length - 1, Math.max(chapter, Number.isSafeInteger(previous) ? previous : 0))))
      accountStorage.setItem(`reading_updated_${book.id}`, String(Date.now()))
      accountStorage.setItem("lastReading", `/read/${book.id}/${chapter + 1}`)
      registerReading(accountStorage, book, chapters.length)
    } catch { setNotice("unavailable") }
  }, [book.id, chapter, chapters.length, setNotice])

  return <div ref={reader.scrollRef} className="tq-read-scroll overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
    style={{ height: "calc(100dvh - var(--tloque-top-inset,0px) - env(safe-area-inset-top) - env(safe-area-inset-bottom))", background: READING_MODE_BG[settings.readingMode], color: ink }}>
    <header className="fixed inset-x-0 z-10 flex items-center justify-between p-2" style={{ background: bar, top: "calc(var(--tloque-top-inset,0px) + env(safe-area-inset-top))" }}>
      <button className="min-h-11 px-3 text-sm underline" onClick={() => { reader.flush(); onClose() }}>Mis descargas</button>
      <span className="text-xs">Sin conexión</span>
      <button aria-label={t("sectionReading")} className="min-h-11 min-w-11" onClick={() => { reader.flush(); setOptions(true) }}>Aa</button>
      <div ref={reader.progressRef} className="absolute bottom-0 start-0 h-0.5" style={{ background: accent }} />
    </header>
    <main className="tq-read-column" style={{ maxWidth: columnWidth(settings) }}>
      <header className="tq-read-open">
        <div className="tq-byline">{book.title} · {book.author}</div>
        <div className="tq-read-kicker" style={{ color: accent }}>{t("chapter")} {chapter + 1} · {minutes} min</div>
        <h1 dir="auto">{active.title || book.title}</h1>
      </header>
      <article key={chapter} data-reader-text="" dir="auto" lang={book.originalLanguage || undefined}
        className={`tq-read-text${settings.readingIndent ? " indent" : ""}`} style={readerType(settings)}>{paragraphs}</article>
      <nav className="mt-10 flex items-center justify-between gap-3" aria-label={t("chapters")}>
        <button className="min-h-11 disabled:opacity-40" disabled={chapter === 0} onClick={() => reader.goTo(chapter - 1)}>{t("prevChapter")}</button>
        <button className="min-h-11 disabled:opacity-40" disabled={chapter === chapters.length - 1} onClick={() => reader.goTo(chapter + 1)}>{t("nextChapter")}</button>
      </nav>
      {chapter === chapters.length - 1 && <button disabled={finished} className="mt-8 min-h-11 underline" onClick={() => {
        try {
          accountStorage.setItem(`reading_completed_${book.id}`, "true")
          accountStorage.setItem(`reading_updated_${book.id}`, String(Date.now()))
          setFinished(true)
        } catch { setNotice("unavailable") }
      }}>{finished ? copy.finished : copy.finish}</button>}
    </main>
    <ReaderTools reader={reader} chapter={chapter} chapters={chapters} title={book.title} bar={bar} ink={ink} />
    <ReadingSettings open={options} sample={text.slice(0, 200)} onClose={() => setOptions(false)} />
  </div>
}
