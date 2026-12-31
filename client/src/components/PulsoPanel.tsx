import GutenbergDrafts from "./GutenbergDrafts"
import { editionShelf } from "@shared/edition-shelf"
import { useMemo, useState } from "react"
import { useLocation } from "wouter"
import { BookOpen, Bookmark, Flame, LibraryBig, PenLine, X } from "lucide-react"
import { accountStorage } from "@/lib/account-context"
import { useBooks, useMyBooks } from "@/hooks/use-books"
import { useAuth } from "@/hooks/useAuth"
import { genreConfigFor } from "@/context/GenreContext"
import { useSettings } from "@/context/SettingsContext"
import { pulseSnapshot } from "@shared/pulse"
import AccessibleDialog from "./AccessibleDialog"

const action = "flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[.04] px-3 py-2 text-sm text-stone-100 hover:bg-white/10"
const row = "flex w-full items-center gap-3 border-b border-white/10 py-3 text-start last:border-0 hover:bg-white/[.035]"
type Tab = "read" | "write" | "discover"

export default function PulsoPanel({open, onClose}: {open: boolean; onClose: () => void}) {
  const [, navigate] = useLocation()
  const { settings, t } = useSettings()
  const { isLoggedIn } = useAuth()
  const { data: catalog } = useBooks("", open)
  const mine = useMyBooks(open && isLoggedIn)
  const [tab, setTab] = useState<Tab>("read")
  const [shelf] = useState(() => editionShelf(accountStorage))
  const [expanded, setExpanded] = useState(false)
  const [marked, setMarked] = useState(false)
  const pulse = useMemo(() => pulseSnapshot(accountStorage, catalog, mine.data), [catalog, mine.data, open])
  const es = settings.language === "es"
  const txt = (a: string, b: string) => es ? a : b
  const go = (url: string) => { onClose(); navigate(url) }
  const latest = pulse.last && pulse.readings[0]
  const name = (b: {title: string; id: string}) => b.title || txt("Obra ", "Work ") + "#" + b.id
  const list = pulse.readings.filter(b => marked ? b.markCount > 0 : b !== latest)
  const tabs = [
    ["read", txt("Lecturas", "Reading")],
    ["write", txt("Escritura", "Writing")],
    ["discover", txt("Descubrir", "Discover")],
  ] as const
  const marks = (b: typeof pulse.readings[number]) => b.markCount > 0 && (
    <button data-testid={"pulse-marks-" + b.id} className={action + " shrink-0"}
      aria-label={txt("Marcadores de ", "Bookmarks for ") + name(b)}
      onClick={() => go(b.path + "?marks=1")}><Bookmark size={16} />{b.markCount}</button>)
  const detail = (b: typeof pulse.readings[number]) =>
    <span className="block text-sm text-stone-300">{t("chapter")} {b.chapter}{b.chapterCount > 0 && " / " + b.chapterCount}
      {b.completed ? txt(" · Terminada", " · Finished") : b.percent != null && b.percent > 0 ? " · " + b.percent + "%" : ""}</span>
  return <AccessibleDialog open={open} onClose={onClose} title={t("yourPulse")} sheet style={{background:"#101014",maxWidth:"40rem",border:"1px solid #e2c79838"}}>
    <header className="flex shrink-0 items-center justify-between px-5 py-3">
      <h2 className="font-display text-2xl text-stone-50">{t("yourPulse")}</h2>
      <button className={action} onClick={onClose} aria-label={t("closeAction")}><X size={18}/></button>
    </header>
    <nav className="grid shrink-0 grid-cols-3 border-b border-white/10 px-3" aria-label={t("yourActivity")}>
      {tabs.map(([value,label]) => <button key={value} data-testid={"pulse-" + value}
        aria-pressed={tab === value} onClick={() => setTab(value)}
        className={"min-h-11 border-b-2 text-sm " + (tab === value ? "border-amber-200 text-amber-100" : "border-transparent text-stone-300")}>{label}</button>)}
    </nav>
    <div key={tab} className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
    {tab === "read" && <div className="space-y-5">
      {latest ? <div className="overflow-hidden rounded-2xl border border-amber-200/20 bg-gradient-to-br from-amber-200/10 to-transparent p-4">
        <p className="text-xs font-medium uppercase tracking-[.15em] text-amber-200">{txt("Última lectura", "Last read")}</p>
        <h3 dir="auto" className="mb-1 mt-2 break-words font-serif text-2xl leading-tight">{name(latest)}</h3>
        {latest.author && <p className="mb-3 text-sm text-stone-300">{latest.author}</p>}
        {detail(latest)}
        {latest.percent != null && <div className="mt-2 h-1 overflow-hidden rounded bg-white/10"><div style={{width: latest.percent+"%"}} className="h-full bg-amber-200"/></div>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button data-testid="pulse-resume" className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-100 px-3 text-sm font-semibold text-zinc-950" onClick={() => go(latest.path)}>
            <BookOpen size={17}/>{txt("Retomar", "Resume")}</button>
          <button className={action} onClick={() => go("/book/" + latest.id)}>{txt("Ficha","Details")}</button>
          {marks(latest)}
        </div>
      </div> : <div className="space-y-3"><p>{txt("Aquí podrás retomar el último libro que abras en el lector.", "Your most recent read will appear here.")}</p>
        <button className={action + " w-full"} onClick={() => setTab("discover")}>{txt("Buscar mi próxima lectura", "Find my next read")}</button></div>}
      <section aria-label={t("yourActivity")} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-300">
          <span data-testid="pulse-days" className="flex items-center gap-2 text-amber-100"><Flame size={17}/>
          {pulse.days} {pulse.days === 1 ? txt("día de racha","day streak") : txt("días de racha","day streak")}</span>
          <span>{txt("Últimos 7 días aquí","Last 7 days here")}</span>
        </div>
        <div className="grid grid-cols-7 gap-1">{pulse.week.map(({date, active}) =>
          <div key={date.toDateString()} className={"rounded-lg py-2 text-center text-xs " + (active ? "bg-amber-200 text-zinc-950" : "bg-white/5 text-stone-300")}
            aria-label={date.toLocaleDateString(settings.language) + (active ? txt(" con lectura"," read") : txt(" sin registro"," unrecorded"))}>
            {date.toLocaleDateString(settings.language, {weekday:"short"})}<span className="block text-sm">{date.getDate()}</span></div>)}</div>
        <p className="text-sm text-stone-300">{txt("Obras abiertas", "Opened")} · {pulse.readings.length}　{txt("Terminadas","Finished")} · {pulse.finished}</p>
        {pulse.favorite && <p className="text-sm text-stone-300">{txt("Género más leído", "Top genre")} · {genreConfigFor(pulse.favorite).label === "Todos" ? pulse.favorite : t(genreConfigFor(pulse.favorite).tKey)}</p>}
      </section>
      <div className="flex flex-wrap gap-2">
        <button className={action + " flex-1"} onClick={() => go("/library?tab=saved")}>{txt("Guardados", "Saved")} · {pulse.saved}</button>
        <button aria-pressed={marked} className={action + " flex-1 aria-pressed:border-amber-200"} onClick={() => setMarked(!marked)}>{txt("Marcadores","Bookmarks")}</button>
      </div>
      {list.length > 0 ? <section>
        <h3 className="font-serif text-lg">{marked ? txt("Con marcadores", "With bookmarks") : txt("Otras lecturas","Other reads")}</h3>
        {list.slice(0, expanded ? list.length : 4).map(b => <div key={b.id} className={row}>
          <button className="min-h-11 min-w-0 flex-1 text-start" onClick={() => go(b.path)}>
            <span className="block truncate font-serif text-base">{name(b)}</span>{detail(b)}</button>{marks(b)}
        </div>)}
        {list.length > 4 && <button className={action + " mt-2 w-full"} onClick={() => setExpanded(!expanded)}>{expanded ? txt("Ver menos","Show less") : txt("Ver todas","Show all")}</button>}
      </section> : marked && <p className="text-sm text-stone-300">{txt("Usa el marcador al pie del lector para guardar un pasaje.", "Use the bookmark in the reader to save a passage.")}</p>}
    </div>}
    {tab === "write" && <div className="space-y-4">
      {isLoggedIn && <div className="flex flex-wrap gap-2">
        <button className={action + " flex-1"} onClick={() => go("/editor")}><PenLine size={17}/>{txt("Nuevo libro","New book")}</button>
        <button className={action + " flex-1"} onClick={() => go("/editor?type=story")}>{txt("Nuevo cuento","New story")}</button></div>}
      <div className="flex flex-wrap gap-2">
        <button className={action + " flex-1"} onClick={() => go("/library?tab=drafts")}>{txt("Borradores","Drafts")} · {pulse.drafts.length}</button>
        <button className={action + " flex-1"} onClick={() => go("/library?tab=published")}>{t("published")} · {pulse.published}</button>
      </div>
      {mine.isError && <button className={action} onClick={() => void mine.refetch()}>{txt("Solo datos locales · Reintentar", "Local data only · Retry")}</button>}
      {pulse.drafts.length > 0 && <section><h3 className="font-serif text-xl">{txt("Seguir escribiendo", "Continue writing")}</h3>
        {pulse.drafts.slice(0, 6).map(b => <button key={b.id} className={row} onClick={() => go("/editor?id="+b.id+"&status=draft")}>
          <PenLine className="shrink-0 text-amber-200" size={18}/><span className="min-w-0 truncate">{b.title || txt("Sin título", "Untitled")}</span></button>)}</section>}
      <GutenbergDrafts go={go}/>
    </div>}
    {tab === "discover" && <div className="space-y-4">
      <button className={action + " w-full text-amber-100"} data-testid="pulse-gutenberg" onClick={() => go("/library?explore=gutenberg")}><LibraryBig size={18}/>Project Gutenberg</button>
      {!!shelf.length && <section>
        <h3 className="font-serif text-xl">{txt("Para revisar en Gutenberg", "Saved from Gutenberg")}</h3>
        {shelf.map(b => <button key={b.gutenbergId} className={row} onClick={()=>go("/library?explore=gutenberg&edition="+b.gutenbergId)}>
          <Bookmark size={17} className="shrink-0 text-amber-200"/><span className="min-w-0">
            <span className="block truncate font-serif text-lg">{b.title}</span>
            <span className="block truncate text-sm text-stone-300">{b.author} · #{b.gutenbergId}</span></span></button>)}
        </section>}
      {pulse.suggestions.length > 0 && <section><h3 className="font-serif text-xl">{txt("Por descubrir","To discover")}</h3>
        {pulse.suggestions.map(book => <button key={book.id} className={row} onClick={() => go("/book/"+book.id)}>
          <BookOpen className="shrink-0" style={{color:genreConfigFor(book.genre).color}} size={20}/>
          <span className="min-w-0"><span className="block truncate font-serif text-lg">{book.title}</span><span className="block truncate text-sm text-stone-300">{book.author}</span></span></button>)}</section>}
      <button className={action + " w-full"} onClick={() => go("/")}>{txt("Ver catálogo", "Browse catalog")}</button>
    </div>}
    </div>
  </AccessibleDialog>
}
