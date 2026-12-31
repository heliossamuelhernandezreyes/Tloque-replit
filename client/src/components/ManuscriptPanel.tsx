import { useRef, useState } from "react"
import { X, BookOpen, PenLine, CheckCircle2 } from "lucide-react"
import { useSettings, READING_MODE_BG, READING_MODE_TEXT } from "@/context/SettingsContext"
import { columnWidth, readerAccent, readerType } from "@/lib/reader-design"
import { chapterMatches } from "@shared/reading-place"
import { narrativeParagraphsFor } from "@shared/narrative-reader"
import { joinSections, MAX_SECTIONS, moveSection, type Section, type reviewManuscript, type sectionStats } from "@shared/manuscript-tools"
import AccessibleDialog from "./AccessibleDialog"
import "./reader.css"

const button = "min-h-11 rounded-xl border border-white/15 px-3 py-2 text-sm text-zinc-100 hover:bg-white/10 disabled:opacity-40"
const field = "min-h-11 min-w-0 rounded-xl border border-white/15 bg-zinc-950 p-2.5 text-base text-white"
export type ManuscriptView = "check" | "preview" | "organize" | "import"
interface Props {
  book: { title: string; author: string; chapters: Section[]; type: string; synopsis: string }
  index: number
  initial: ManuscriptView
  report: ReturnType<typeof reviewManuscript>
  stats: ReturnType<typeof sectionStats>[]
  onClose: () => void
  edit: (index?: number) => void
  apply: (chapters: Section[], index: number) => void
  publish: () => void
  classic?: number
}

export default function ManuscriptPanel({ book, index, initial, report, stats, onClose, edit, apply, publish, classic }: Props) {
  const { settings } = useSettings()
  const [view, setView] = useState(initial)
  const [query, setQuery] = useState("")
  const [current, setCurrent] = useState(index)
  const [target, setTarget] = useState(String(index + 1))
  const [source, setSource] = useState<{ text: string; title: string; chapters: Section[] } | null>(null)
  const [detect, setDetect] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const selectedFile = useRef(0)
  const chapter = book.chapters[current]
  const blank = book.chapters.length === 1 && !book.chapters[0].content.length && (!book.chapters[0].title || book.chapters[0].title === "Capítulo 1")
  const incoming = source && (detect ? source.chapters : [{title:source.title, content:source.text}])
  const incomingCount = (blank ? 0 : book.chapters.length) + (incoming?.length || 0)
  const exceeds = incomingCount > MAX_SECTIONS || incoming?.some(c => c.content.length > 2_000_000)
  const canStructure = book.type !== "story" || book.chapters.length > 1
  const labels = { check: "Revisión", preview: "Vista previa", organize: "Índice", import: "Importar TXT" }
  const page = (i: number) => { setCurrent(i); setTarget(String(i + 1)); setError("") }
  async function readText(file?: File) {
    if (!file) return
    const token = ++selectedFile.current
    setSource(null); setLoading(true); setError("")
    try {
      if (!/\.txt$/i.test(file.name) || file.size > 8_000_000) throw new Error("Elige un archivo .txt de hasta 8 MB.")
      const text = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g, "\n")
      if (!text.trim() || text.includes("\0")) throw new Error("No se encontró texto legible.")
      const {detectChapters, fitGutenbergChapters} = await import("@shared/chapter-ingest")
      const detected = detectChapters(text, settings.language)
      const title = file.name.replace(/\.txt$/i, "").slice(0, 180) || "Texto"
      const chapters = fitGutenbergChapters(detected.length === 1 ? [{ title, content:text }] : detected)
      if (token === selectedFile.current) {
        setDetect(book.type !== "story")
        setSource({title, text, chapters})
      }
    } catch (e) {
      if (token === selectedFile.current) setError(e instanceof TypeError ? "No se pudo leer. Usa un archivo de texto UTF-8." : e instanceof Error ? e.message : "No se pudo abrir el archivo.")
    } finally { if (token === selectedFile.current) setLoading(false) }
  }
  return <AccessibleDialog sheet open title="Manuscrito" onClose={onClose} style={{maxWidth:"50rem", background:"#101014"}}>
    <header className="flex shrink-0 items-center justify-between gap-2 px-4 py-3">
      <div className="min-w-0"><h2 className="truncate font-serif text-xl">{book.title || "Sin título"}</h2>
        <p className="text-sm text-stone-300">{report.words.toLocaleString("es-MX")} palabras · {report.minutes} min · {book.chapters.length} {book.chapters.length === 1 ? "capítulo" : "capítulos"}</p>
      </div>
      <button className={button} onClick={onClose} aria-label="Cerrar manuscrito"><X size={18}/></button>
    </header>
    <nav aria-label="Herramientas de manuscrito" className="flex shrink-0 flex-wrap border-y border-white/10 px-1">
      {(Object.keys(labels) as ManuscriptView[]).map(key => <button key={key} data-testid={"ms-"+key}
        aria-pressed={view===key} className="min-h-11 flex-auto border-b-2 border-transparent px-2 text-sm text-zinc-300 aria-pressed:border-amber-200 aria-pressed:text-amber-100"
        onClick={() => {setError("");setView(key)}}>{labels[key]}</button>)}
    </nav>
    <div className="min-h-0 overflow-y-auto overscroll-contain" key={view==="preview" ? view+current : view}>
      {view === "check" && <div className="space-y-4 p-4 sm:p-6">
        <h3 className="font-serif text-xl">{report.errors.length ? "Antes de publicar" : report.warnings.length ? "Puntos para revisar" : "Lista para revisar los permisos"}</h3>
        <div className="rounded-xl border border-white/10 p-4 text-base">
          <p>{book.author || "Sin autor"} · {book.type === "story" ? "Cuento" : "Libro"}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-300">{book.synopsis || "Sin sinopsis"}</p>
          {!!classic && <a className="mt-3 block text-sm text-amber-100 underline" href={"https://www.gutenberg.org/ebooks/"+classic} target="_blank" rel="noreferrer">Consultar la edición original #{classic}</a>}
        </div>
        {[...report.errors, ...report.warnings].map((item,i) => <button key={i} className={button+" block w-full text-start"}
          onClick={()=>edit(item.section)}>
          <span className={i<report.errors.length ? "text-rose-200" : "text-amber-200"}>{i<report.errors.length ? "Corregir" : "Revisar"} · </span>
          {item.section !== undefined && "Cap. " + (item.section+1) + " · "}{item.label}</button>)}
        <p className="text-sm text-zinc-300">La vista previa es privada. Para publicar, revisa los permisos de esta versión y confirma al final.</p>
        <div className="flex flex-wrap gap-2">
          <button className={button+" flex flex-1 items-center justify-center gap-2"} onClick={()=>setView("preview")}><BookOpen size={16}/>Leer borrador</button>
          <button data-testid="ms-permissions" disabled={!!report.errors.length} className={button+" flex flex-1 items-center justify-center gap-2 bg-amber-100 !text-zinc-950 hover:!bg-amber-200"} onClick={publish}><CheckCircle2 size={16}/>Revisar permisos</button>
        </div>
      </div>}
      {view === "preview" && <>
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-zinc-950 p-3">
          <select className={field+" max-w-full flex-1"} aria-label="Capítulo de la vista previa" value={current} onChange={e=>page(Number(e.target.value))}>
            {book.chapters.map((c,i)=><option key={i} value={i}>{i+1} · {c.title || "Sin título"}</option>)}
          </select>
          <button className={button+" flex items-center gap-2"} onClick={()=>edit(current)}><PenLine size={16}/>Editar</button>
        </div>
        <article key={current} data-testid="ms-proof" className="min-h-[46vh] break-words px-5 py-8 [overflow-wrap:anywhere]" style={{background:READING_MODE_BG[settings.readingMode], color:READING_MODE_TEXT[settings.readingMode]}}>
          <div className="mx-auto" style={{maxWidth:columnWidth(settings)}}>
            <div className="mb-8 text-center">
              <p className="text-sm" style={{color:readerAccent(settings.readingMode)}}>Vista previa privada · Capítulo {current+1}</p>
              <h3 className="mt-3 font-serif text-3xl" dir="auto">{chapter.title || book.title}</h3>
            </div>
            <div className={"tq-read-text"+(settings.readingIndent?" indent":"")} dir="auto" style={readerType(settings)}>
              {narrativeParagraphsFor(chapter.content).map((p,i)=><p key={i}>{p}</p>)}
            </div>
          </div>
        </article>
        <div className="flex justify-between gap-2 p-3"><button className={button} disabled={!current} onClick={()=>page(current-1)}>Anterior</button>
          <button className={button} disabled={current+1===book.chapters.length} onClick={()=>page(current+1)}>Siguiente</button></div>
      </>}
      {view === "organize" && <div className="space-y-4 p-4">
        <input className={field+" w-full"} placeholder="Buscar por título o número" aria-label="Buscar en el manuscrito" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="max-h-[32dvh] overflow-y-auto rounded-xl border border-white/10">
          {book.chapters.map((c,i) => chapterMatches(c.title,i,query) ? <button className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-start aria-pressed:bg-amber-100/10 aria-pressed:text-amber-100"
            key={i} aria-pressed={current===i} onClick={()=>page(i)}>
            <span className="text-sm tabular-nums text-amber-200">{i+1}</span>
            <span className="min-w-0 flex-1 truncate">{c.title || "Sin título"}</span>
            <span className="text-xs text-stone-300">{stats[i].words || "Vacío"}</span></button> : null)}
          {!book.chapters.some((c,i)=>chapterMatches(c.title,i,query)) && <p className="p-3 text-sm">Sin coincidencias</p>}
        </div>
        <p className="break-words font-serif text-lg">{current+1} · {chapter.title || "Sin título"}</p>
        <div className="flex flex-wrap gap-2"><button className={button+" flex-1"} onClick={()=>edit(current)}>Editar capítulo</button><button className={button+" flex-1"} onClick={()=>setView("preview")}>Leer capítulo</button></div>
        {canStructure && book.chapters.length>1 && <>
          <label className="flex flex-wrap items-center gap-2 text-sm">Mover a la posición
            <input className={field+" w-20"} type="number" min={1} max={book.chapters.length} value={target} onChange={e=>setTarget(e.target.value)}/>
            <button className={button} data-testid="ms-move" disabled={!Number.isInteger(Number(target)) || Number(target) < 1 || Number(target)>book.chapters.length || Number(target)===current+1}
              onClick={()=>apply(moveSection(book.chapters,current,Number(target)-1),Number(target)-1)}>Mover</button>
          </label>
          {current+1 < book.chapters.length && <button className={button} onClick={()=>{
            const joined = joinSections(book.chapters,current)
            if (joined === book.chapters) {setError("La unión excede el límite de caracteres del capítulo.");return}
            if (window.confirm("¿Unir con el capítulo siguiente? Su título se conservará dentro del texto.")) apply(joined,current)
          }}>Unir con el siguiente</button>}
          <p className="text-sm text-zinc-300">Si ya dirigiste escenas, revisa su posición después de modificar el orden.</p>
        </>}
      </div>}
      {view === "import" && <div className="space-y-4 p-4">
        <h3 className="font-serif text-xl">Traer un manuscrito</h3>
        <p className="text-sm leading-relaxed text-zinc-300">Archivo TXT en UTF-8 de hasta 8 MB. Puedes revisar la división antes de incorporarlo al borrador. Lo que ya escribiste se conserva.</p>
        <input aria-label="Elegir archivo TXT" className="w-full text-sm file:me-3 file:min-h-11 file:rounded-xl file:bg-amber-100 file:px-3 file:text-zinc-950"
          type="file" accept=".txt,text/plain" onChange={e=>void readText(e.target.files?.[0])}/>
        {loading && <p role="status">Leyendo el archivo…</p>}
        {incoming && <>
          {book.type!=="story" && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={detect} onChange={e=>setDetect(e.target.checked)}/>Detectar capítulos</label>}
          <p>{incoming.length} {incoming.length===1?"sección":"secciones"} · {source?.text.length.toLocaleString("es-MX")} caracteres</p>
          <ol className="max-h-44 overflow-y-auto rounded-xl border border-white/10 p-3 text-sm">{incoming.map((c,i)=><li key={i} className="truncate py-1">{i+1}. {c.title}</li>)}</ol>
          {exceeds && <p role="alert">Se admiten hasta 500 capítulos de dos millones de caracteres cada uno.</p>}
          <button className={button} disabled={exceeds} data-testid="ms-apply" onClick={()=>apply(blank?incoming:[...book.chapters,...incoming],blank?0:book.chapters.length)}>{blank ? "Incorporar al borrador" : "Añadir al final"}</button>
        </>}
      </div>}
      {!!error && <p className="px-4 pb-4 text-rose-200" role="alert">{error}</p>}
    </div>
  </AccessibleDialog>
}
