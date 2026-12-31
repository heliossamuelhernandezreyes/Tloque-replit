import { useEffect, useMemo, useState } from "react"
import { Bookmark, List, Search, Trash2, X } from "lucide-react"
import { useSettings } from "@/context/SettingsContext"
import type { ReadingControls } from "@/hooks/use-reading-place"
import { readerAccent, readerCopy } from "@/lib/reader-design"
import { chapterMatches, chapterPercent } from "@shared/reading-place"
import { narrativeParagraphsFor } from "@shared/narrative-reader"
import AccessibleDialog from "./AccessibleDialog"

type Chapter = { title?: string; content?: string }
interface Props {
  initialMarks?: boolean
  onSeen?: () => void
  reader: ReadingControls
  chapters: Chapter[]
  chapter: number
  title: string
  bar: string
  ink: string
}

function Index({ reader, chapters, chapter, title, initialMarks, onSeen }: Props) {
  const { settings, t } = useSettings()
  const copy = readerCopy(settings.language)
  const [bookmarks, setBookmarks] = useState(!!initialMarks)
  useEffect(() => { if (initialMarks) onSeen?.() }, [initialMarks, onSeen])
  const [query, setQuery] = useState("")
  const results = useMemo(() => chapters.map((item, i) => ({ name: item.title?.trim() || "", i }))
    .filter(row => chapterMatches(row.name, row.i, query)), [query, chapters])

  // Build previews only when requested, from the current, authorized edition.
  const excerpts = useMemo(() => {
    if (!bookmarks) return []
    const cache = new Map<number, string[]>()
    return reader.marks.map(mark => {
      if (!cache.has(mark.chapter)) cache.set(mark.chapter, narrativeParagraphsFor(chapters[mark.chapter]?.content || ""))
      const text = cache.get(mark.chapter)?.[mark.paragraph] || ""
      const start = Math.max(0, Math.round(mark.fraction * text.length) - 25)
      return (start ? "…" : "") + text.slice(start, start + 135).trim() + (text.length > start + 135 ? "…" : "")
    })
  }, [reader.marks, chapters, bookmarks])

  return <AccessibleDialog open onClose={() => reader.setIndexOpen(false)} title={copy.index} className="tq-read-dialog">
    <header className="tq-read-dialog-head">
      <h2 className="truncate" dir="auto">{title}</h2>
      <button aria-label={t("closeAction")} onClick={() => reader.setIndexOpen(false)}><X size={18} /></button>
    </header>
    <div className="tq-read-switch">
      <button aria-pressed={!bookmarks} onClick={() => setBookmarks(false)}>{copy.index}</button>
      <button aria-pressed={bookmarks} data-testid="reader-marks" onClick={() => setBookmarks(true)}>{copy.marks} · {reader.marks.length}</button>
    </div>
    {!bookmarks && chapters.length > 1 && <label className="tq-read-search">
      <Search size={17} aria-hidden />
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={copy.search} aria-label={copy.search} />
    </label>}
    {bookmarks && <p className="px-5 pb-2 text-sm text-zinc-300">{copy.local}</p>}
    <div key={bookmarks ? "bookmarks" : "chapters"} className="tq-read-items">
      {bookmarks ? (reader.marks.length ? reader.marks.map((mark, i) => (
        <div className="flex items-center gap-2 border-b border-white/10" key={`${mark.chapter}-${mark.paragraph}-${mark.fraction}`}>
          <button className="min-h-11 min-w-0 flex-1 py-4 text-start" data-testid="reader-jump-mark" onClick={() => reader.goTo(mark.chapter, mark)}>
            <span className="block truncate text-sm text-amber-200">{t("chapter")} {mark.chapter + 1} · {chapterPercent(mark.progress)}%</span>
            <span dir="auto" className="mt-1 line-clamp-2 break-words font-serif text-base">{excerpts[i] || chapters[mark.chapter]?.title}</span>
          </button>
          <button className="grid min-h-11 min-w-11 place-items-center" aria-label={copy.remove} onClick={() => reader.remove(mark)}><Trash2 size={17} /></button>
        </div>
      )) : <p className="py-8 text-center text-base text-zinc-300">{copy.empty}</p>) : (
        results.length ? results.map(({ i, name }) => (
          <button className="tq-read-row" key={i} aria-current={i === chapter ? "location" : undefined} onClick={() => reader.goTo(i)}>
            <span>{String(i + 1).padStart(2, "0")}</span>
            <span dir="auto">{name || `${t("chapter")} ${i + 1}`}{i === chapter && <small className="block text-xs">{copy.restart}</small>}</span>
            {reader.marks.some(mark => mark.chapter === i) && <Bookmark size={14} fill="currentColor" aria-label={copy.marks} />}
          </button>
        )) : <p role="status" className="py-8 text-center text-base">{copy.none}</p>
      )}
    </div>
    {reader.notice && <p className="px-5 py-2 text-sm text-amber-100" role="status">{copy[reader.notice]}</p>}
  </AccessibleDialog>
}

export default function ReaderTools(props: Props) {
  const { reader, chapter, chapters, bar, ink } = props
  const { settings, t } = useSettings()
  const copy = readerCopy(settings.language)
  const marked = reader.markHere !== -1
  const { notice, setNotice } = reader
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(""), notice === "unavailable" ? 6000 : 2800)
    return () => window.clearTimeout(timer)
  }, [notice, setNotice])

  return <>
    <nav className="tq-read-foot" style={{ background: bar, color: ink }} aria-label={t("sectionReading")}>
      <div>
        <button onClick={reader.openIndex} aria-label={copy.index} aria-haspopup="dialog" data-testid="reader-index">
          <List size={19} />
          <span className="truncate">{t("chapter")} {chapter + 1} / {chapters.length}</span>
        </button>
        <span className="tq-read-stats">
          <span ref={reader.percentRef} data-testid="reader-percent" />
          <span aria-hidden>·</span>
          <span ref={reader.timeRef} title={copy.time} />
        </span>
        <button data-testid="reader-mark" aria-pressed={marked} aria-label={marked ? copy.remove : copy.add}
          style={{ color: marked ? readerAccent(settings.readingMode) : ink }} onClick={reader.toggle}>
          <Bookmark size={19} fill={marked ? "currentColor" : "none"} />
        </button>
      </div>
    </nav>
    {!reader.indexOpen && notice && <div className="tq-read-notice" role="status">{copy[notice]}</div>}
    {reader.indexOpen && <Index {...props} />}
  </>
}
