import { useQueryClient } from "@tanstack/react-query"
import { useToast } from "@/hooks/use-toast"
import { isServerBookId } from "@/lib/editor-workspace"
import { accountStorage as localStorage, accountSessionStorage as sessionStorage, accountFetch as fetch } from "@/lib/account-context"
import { useState, useEffect, useMemo , useRef, useCallback, type CSSProperties } from "react"
import { useBooks } from "../hooks/use-books"
import { useLocation } from "wouter"
import { Layout } from "../components/layout"
import { BookCard } from "../components/book-card"
import useEmblaCarousel from "embla-carousel-react"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"
import { Edit3, Trash2, BookOpen, ChevronLeft, ChevronRight } from "lucide-react"
import { carouselPose } from "@shared/visual-experience"
import { coverFor } from "@/lib/covers"
import { useGenre, GENRE_CONFIG, type Genre } from "@/context/GenreContext"
import { useSettings, LITERARY_QUOTES_I18N } from "@/context/SettingsContext"
import BootExperience from "@/components/BootExperience"
import QueryNotice from "@/components/QueryNotice"

type Book = {
  id:              string | number
  title?:          string
  author?:         string
  genre?:          string
  type?:           string
  reads?:          number
  status?:         string
  synopsis?:       string
  isClassic?:      boolean
  publicationYear?: number
  chapters?:       { content: string }[]
  content?:        string
  openingLine?:    string
  chapterCount?:   number
  coverUrl?:       string
  premiumCoverUrl?: string
}


// Las citas literarias ahora vienen de LITERARY_QUOTES_I18N en SettingsContext


function getOpeningLine(book: Book): string {
  const text = book.openingLine || book.chapters?.[0]?.content || book.content || ""
  if (!text) return ""
  const sentence = text.split(/[.!?…\n]/)[0]?.trim()
  if (!sentence || sentence.length < 10) return ""
  return sentence.length > 80 ? sentence.slice(0, 80) + "…" : sentence
}


// ── Tarjeta propia con press largo ────────────────────────
function OwnBookCard({ book }: { book: any }) {
  const [, setLocation]  = useLocation()
  const [showMenu, setShowMenu] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressing = useRef(false)
  const { cfg }  = useGenre()
  const { t }    = useSettings()

  const startPress = useCallback(() => {
    pressing.current = true
    timerRef.current = setTimeout(() => {
      if (pressing.current) setShowMenu(true)
    }, 600)
  }, [])

  const cancelPress = useCallback(() => {
    pressing.current = false
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  const handleTap = useCallback(() => {
    const wasLong = showMenu
    pressing.current = false
    if (timerRef.current) clearTimeout(timerRef.current)
    if (!wasLong) setLocation(`/book/${book.id}`)
  }, [showMenu, book.id, setLocation])

  const handleDelete = useCallback(async () => {
    if (deleting || !window.confirm(`¿Eliminar “${book.title || "esta obra"}”? Esta acción no se puede deshacer.`)) return
    setDeleting(true)
    try {
      if (isServerBookId(Number(book.id))) {
        const response = await fetch(`/api/books/${book.id}`, { method: "DELETE", credentials: "include" })
        if (!response.ok) {
          const failure = await response.json().catch(() => ({}))
          throw new Error(failure.message || "No se pudo eliminar la obra. Sigue en tu biblioteca.")
        }
      }
      const authored = JSON.parse(localStorage.getItem("novareads_authored") || "[]")
      localStorage.setItem("novareads_authored", JSON.stringify(authored.filter((item: any) => String(item.id) !== String(book.id))))
      window.dispatchEvent(new Event("novareads_authored_changed"))
      void queryClient.invalidateQueries({ queryKey: ["/api/books"] })
      void queryClient.invalidateQueries({ queryKey: ["/api/books/mine"] })
      setShowMenu(false)
    } catch (error) {
      toast({ title: "No se eliminó la obra", description: error instanceof Error ? error.message : "Reintenta cuando tengas conexión.", variant: "destructive" })
    } finally { setDeleting(false) }
  }, [book.id, book.title, deleting, queryClient, toast])

  return (
    <div className="relative">
      <div
        onPointerDown={startPress}
        onPointerUp={handleTap}
        onPointerLeave={cancelPress}
        onContextMenu={(e) => { e.preventDefault(); setShowMenu(true) }}
        style={{ userSelect: "none", WebkitUserSelect: "none", cursor: "pointer" }}
      >
        <BookCard {...book} coverUrl={coverFor(book)} />
      </div>

      <button aria-label={`Opciones de ${book.title}`} className="absolute right-1 top-1 z-20 grid min-h-11 min-w-11 place-items-center rounded-full bg-black/80 text-white" onClick={() => setShowMenu(true)}>•••</button>
      <AnimatePresence>
        {showMenu && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[400]"
              onClick={() => setShowMenu(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.85, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 4 }}
              transition={{ type: "spring", stiffness: 320, damping: 24 }}
              className="absolute top-0 right-0 z-[401] rounded-2xl overflow-hidden min-w-[150px]"
              style={{
                background: "rgba(18,18,24,0.98)",
                border:     "1px solid rgba(255,255,255,0.1)",
                boxShadow:  "0 12px 40px rgba(0,0,0,0.8)",
              }}
            >
              <div className="p-1.5 space-y-0.5">
                <p className="text-xs text-zinc-400 uppercase tracking-widest font-sans px-2 py-1 truncate">
                  {book.title?.slice(0, 18)}{book.title?.length > 18 ? "…" : ""}
                </p>
                <motion.button whileTap={{ scale: 0.97 }}
                  onClick={() => { setShowMenu(false); setLocation(`/book/${book.id}`) }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-sans"
                  style={{ color: "rgba(255,255,255,0.7)" }}>
                  <BookOpen className="w-3.5 h-3.5" /> {t("readBook")}
                </motion.button>
                <motion.button whileTap={{ scale: 0.97 }}
                  onClick={() => { setShowMenu(false); setLocation(`/editor?id=${book.id}&status=${book.status || "published"}`) }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-sans"
                  style={{ color: cfg.color + "cc" }}>
                  <Edit3 className="w-3.5 h-3.5" /> {t("editStory")}
                </motion.button>
                <motion.button whileTap={{ scale: 0.97 }}
                  onClick={handleDelete} disabled={deleting}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-sans"
                  style={{ color: "rgba(255,80,80,0.8)" }}>
                  <Trash2 className="w-3.5 h-3.5" /> {t("deleteBtn")}
                </motion.button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}

export default function Home() {
  const { data: apiBooks, isLoading, isError, usingCachedBooks, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useBooks()
  const { activeGenre, lobbyFilter, cfg, isFiltered } = useGenre()
  const { t, settings } = useSettings()
  const [, setLocation] = useLocation()
  const systemReduced = useReducedMotion()
  const pauseRotation = !!systemReduced || settings.reduceMotion
  const [foreground, setForeground] = useState(() => !document.hidden)
  useEffect(() => {
    const sync = () => setForeground(!document.hidden)
    document.addEventListener("visibilitychange", sync)
    return () => document.removeEventListener("visibilitychange", sync)
  }, [])
  const [spotlightPaused, setSpotlightPaused] = useState(false)
  const [spotlightInteracting, setSpotlightInteracting] = useState(false)

  const [authoredBooks,    setAuthoredBooks]    = useState<Book[]>([])
  const ownedIds = useMemo(
    () => new Set(authoredBooks.map(b => String(b.id))),
    [authoredBooks]
  )
  const [spotlightIndex,   setSpotlightIndex]   = useState(() => Math.floor(Math.random() * 10))
  const [spotlightVisible, setSpotlightVisible] = useState(true)

  useEffect(() => {
    const loadAuthored = () => {
      const authored = JSON.parse(localStorage.getItem("novareads_authored") || "[]")
      setAuthoredBooks(authored.filter((b: Book) =>
        b.status === "published" || b.status === undefined
      ))
    }
    loadAuthored()
    // Re-leer cuando se borra/edita un libro propio (Bug: la pantalla no se actualizaba)
    window.addEventListener("novareads_authored_changed", loadAuthored)
    return () => window.removeEventListener("novareads_authored_changed", loadAuthored)
  }, [])

  // Todos los libros sin duplicados
  // Cachear libros del servidor para que OrbSystem los encuentre en goToRandomBook
  useEffect(() => {
    if (apiBooks?.length) {
      try {
        sessionStorage.setItem("novareads_api_books", JSON.stringify(apiBooks))
      } catch {}
    }
  }, [apiBooks])

  const allBooks = useMemo(() => {
    const api = (apiBooks || []) as Book[]
    const ids = new Set(api.map((b) => String(b.id)))
    return [...authoredBooks.filter(b => !ids.has(String(b.id))), ...api]
  }, [authoredBooks, apiBooks])

  // ── LIBROS POR CATEGORÍA (sin filtro activo) ──────────
  const classics   = useMemo(() => allBooks.filter(b => b.isClassic),                        [allBooks])
  const stories    = useMemo(() => allBooks.filter(b => !b.isClassic && b.type === "story"),  [allBooks])
  const novels     = useMemo(() => allBooks.filter(b => !b.isClassic && b.type === "book"),   [allBooks])
  const sagas      = useMemo(() => allBooks.filter(b => !b.isClassic && b.type === "saga"),   [allBooks])

  // Joyas ocultas — orden estable basado en ID para evitar re-renders aleatorios
  const hiddenGems = useMemo(() => {
    if (allBooks.length <= 4) return []
    // Ordenar por ID de forma que sea estable pero no trivial (por último dígito)
    return [...allBooks]
      .sort((a, b) => (Number(a.id) % 7) - (Number(b.id) % 7))
      .slice(0, 8)
  }, [allBooks])

  // ── LIBROS FILTRADOS (cuando hay filtro activo) ───────
  const filteredBooks = useMemo(() => {
    let books = allBooks
    // Filtro de género — solo aplica si hay un género específico seleccionado
    if (activeGenre !== "todos") {
      books = books.filter(b => b.genre === activeGenre)
    }
    // Filtro de relatos cortos
    if (lobbyFilter === "short") {
      books = books.filter(b => b.type === "story")
    }
    return books
  }, [allBooks, activeGenre, lobbyFilter])

  // Libros para el spotlight — evitar clásicos en el spotlight principal
  const spotlightPool = useMemo(() => {
    const pool = isFiltered ? filteredBooks : allBooks.filter(b => !b.isClassic)
    return pool.length > 0 ? pool : allBooks
  }, [allBooks, filteredBooks, isFiltered])

  // ── SPOTLIGHT ROTATIVO ───────────────────────────────
  useEffect(() => {
    if (!foreground || spotlightPool.length < 2 || spotlightPaused || spotlightInteracting || pauseRotation) return
    let swap: ReturnType<typeof setTimeout> | undefined
    const interval = setInterval(() => {
      setSpotlightVisible(false)
      swap = setTimeout(() => {
        setSpotlightIndex(prev => {
          let next = Math.floor(Math.random() * spotlightPool.length)
          if (spotlightPool.length > 1 && next === prev) {
            next = (next + 1) % spotlightPool.length
          }
          return next
        })
        setSpotlightVisible(true)
      }, 400)
    }, 7000)
    return () => { clearInterval(interval); if (swap) clearTimeout(swap); setSpotlightVisible(true) }
  }, [spotlightPool.length, activeGenre, spotlightPaused, spotlightInteracting, pauseRotation, foreground])

  useEffect(() => {
    setSpotlightIndex(Math.floor(Math.random() * Math.max(1, 8)))
    setSpotlightVisible(true)
  }, [activeGenre, lobbyFilter])

  if (isLoading && allBooks.length === 0) {
    return (
      <Layout>
        <BootExperience compact />
      </Layout>
    )
  }

  const spotlightBook = spotlightPool[spotlightIndex % Math.max(1, spotlightPool.length)]

  return (
    <Layout>
      {/* fondo reactivo */}
      <div className="fixed inset-0 -z-10 pointer-events-none">
        <div className="absolute inset-0 bg-gradient-to-b from-black via-zinc-950 to-black" />
        <motion.div
          key={activeGenre}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.8 }}
          className="absolute rounded-full pointer-events-none"
          style={{
            width: "80vw", height: "80vw",
            top: "5%", left: "10%",
            background: `radial-gradient(circle, ${cfg.glow}12, transparent 70%)`,
            filter: "blur(50px)",
          }}
        />
      </div>

      <div className="pt-4 sm:pt-8 pb-36 space-y-6 sm:space-y-10">
        {(isError || usingCachedBooks) && <div className="px-4 sm:px-6">
          <QueryNotice error={isError} cached={usingCachedBooks} onRetry={() => { void refetch() }} />
        </div>}

        {/* ── INDICADOR DE FILTRO ACTIVO ── */}
        <AnimatePresence>
          {isFiltered && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{    opacity: 0, height: 0 }}
              className="px-4 sm:px-6 overflow-hidden"
            >
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-sans"
                style={{
                  background: `${cfg.glow}10`,
                  border:     `1px solid ${cfg.color}22`,
                }}
              >
                <span style={{ color: cfg.color + "cc" }}>✦</span>
                <span style={{ color: cfg.color + "99" }}>
                  {activeGenre !== "todos" && lobbyFilter === "short"
                    ? `${t(cfg.tKey)} · ${t("soloRelatos")}`
                    : activeGenre !== "todos"
                    ? t(cfg.tKey)
                    : t("soloRelatos")
                  }
                </span>
                <span className="ml-auto text-zinc-400 text-xs">
                  {filteredBooks.length}{" "}
                  {filteredBooks.length === 1 ? t("stories").slice(0,-1) : t("stories")}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {spotlightBook && <div className="mx-4 flex items-center justify-between text-sm text-zinc-300 sm:mx-6">
          <span>Descubrir lecturas</span><button className="min-h-11 rounded-lg border border-white/25 px-3" aria-pressed={spotlightPaused || pauseRotation} disabled={pauseRotation} onClick={() => setSpotlightPaused(value => !value)}>{spotlightPaused || pauseRotation ? "Rotación pausada" : "Pausar rotación"}</button>
        </div>}
        {/* ── SPOTLIGHT ── */}
        {spotlightBook && (
          <AnimatePresence mode="wait">
            {spotlightVisible && (
              <motion.div
                key={`spot-${spotlightIndex}-${activeGenre}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{    opacity: 0 }}
                transition={{ duration: 0.5 }}
                className="relative mx-4 sm:mx-6 rounded-2xl overflow-hidden cursor-pointer"
                style={{
                  minHeight:  180,
                  background: "rgba(0,0,0,0.4)",
                  border:     `1px solid ${cfg.color}18`,
                }}
                role="link" tabIndex={0} aria-label={spotlightBook.title}
                onMouseEnter={() => setSpotlightInteracting(true)} onMouseLeave={() => setSpotlightInteracting(false)}
                onFocus={() => setSpotlightInteracting(true)} onBlur={() => setSpotlightInteracting(false)}
                onKeyDown={event => { if (event.key === "Enter") setLocation(`/book/${spotlightBook.id}`) }}
                onClick={() => setLocation(`/book/${spotlightBook.id}`)}
              >
                {spotlightBook.coverUrl && (
                  <div className="absolute inset-0">
                    <img loading="lazy" src={spotlightBook.coverUrl} alt="" aria-hidden
                      className="w-full h-full object-cover opacity-25"
                      style={{ filter: "blur(20px)", transform: "scale(1.1)" }} />
                    <div className="absolute inset-0"
                      style={{ background: "linear-gradient(to right, rgba(0,0,0,0.85), rgba(0,0,0,0.4))" }} />
                  </div>
                )}

                <div className="absolute inset-0 pointer-events-none"
                  style={{ background: `radial-gradient(ellipse at 80% 50%, ${cfg.glow}20, transparent 60%)` }} />

                <div className="relative z-10 flex items-center gap-4 p-4 sm:p-5">
                  {/* portada */}
                  <motion.div
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0   }}
                    transition={{ delay: 0.15 }}
                    className="shrink-0"
                  >
                    <div className="rounded-lg overflow-hidden shadow-2xl"
                      style={{
                        width: 72, aspectRatio: "2/3",
                        boxShadow: `0 8px 32px rgba(0,0,0,0.8), 0 0 20px ${cfg.glow}40`,
                      }}>
                      {spotlightBook.coverUrl ? (
                        <img loading="lazy" src={spotlightBook.coverUrl} alt={spotlightBook.title}
                          className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center"
                          style={{ background: cfg.bg }}>
                          <span className="text-xs" style={{ color: cfg.color + "60" }}>✦</span>
                        </div>
                      )}
                    </div>
                  </motion.div>

                  {/* texto */}
                  <motion.div
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0  }}
                    transition={{ delay: 0.2 }}
                    className="flex-1 min-w-0 space-y-2"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* badge principal */}
                      <span
                        className="text-xs tracking-[0.22em] uppercase font-sans px-2 py-0.5 rounded-full"
                        style={{
                          background: spotlightBook.isClassic
                            ? "rgba(255,210,100,0.12)" : `${cfg.glow}18`,
                          color: spotlightBook.isClassic
                            ? "rgba(255,210,100,0.85)" : cfg.color + "aa",
                          border: spotlightBook.isClassic
                            ? "1px solid rgba(255,210,100,0.25)" : `1px solid ${cfg.color}25`,
                        }}
                      >
                        {spotlightBook.isClassic
                          ? `${t("classicBadge")} · ${spotlightBook.publicationYear || t("publicDomain")}`
                          : t("discoveryLabel")
                        }
                      </span>
                      {/* badge de género */}
                      {spotlightBook.genre && (
                        <span className="text-xs text-zinc-400 font-sans uppercase tracking-wider">
                          {t(GENRE_CONFIG[spotlightBook.genre as Genre]?.tKey || "")}
                        </span>
                      )}
                    </div>

                    <h3 className="font-display font-bold text-white text-base sm:text-lg leading-tight line-clamp-2"
                      style={{ textShadow: `0 0 20px ${cfg.glow}30` }}>
                      {spotlightBook.title}
                    </h3>

                    <p className="text-zinc-400 text-xs font-sans">
                      {spotlightBook.author}
                    </p>

                    {getOpeningLine(spotlightBook) && (
                      <p className="text-xs font-serif leading-relaxed line-clamp-2 italic"
                        style={{ color: spotlightBook.isClassic ? "rgba(255,210,100,0.5)" : cfg.color + "66" }}>
                        "{getOpeningLine(spotlightBook)}"
                      </p>
                    )}
                  </motion.div>

                  <motion.div
                    animate={{ x: [0, 4, 0] }}
                    transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                    className="shrink-0 text-xl"
                    style={{ color: cfg.color + "50" }}
                  >
                    ›
                  </motion.div>
                </div>

                {/* indicadores */}
                {spotlightPool.length > 1 && (
                  <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex gap-1">
                    {spotlightPool.slice(0, Math.min(6, spotlightPool.length)).map((_, i) => (
                      <div key={i}
                        className="rounded-full transition-all duration-500"
                        style={{
                          width:  i === spotlightIndex % Math.min(6, spotlightPool.length) ? 14 : 4,
                          height: 4,
                          background: i === spotlightIndex % Math.min(6, spotlightPool.length)
                            ? cfg.color : "rgba(255,255,255,0.15)",
                        }}
                      />
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        )}

        {/* ── VACÍO ── */}
        {isFiltered && filteredBooks.length === 0 && !isLoading && !isError && !usingCachedBooks && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="flex flex-col items-center justify-center py-24 gap-3 px-8 text-center"
          >
            <p className="text-zinc-400 text-sm font-sans">
              No hay historias de{" "}
              {activeGenre !== "todos" ? t(cfg.tKey).toLowerCase() : t("relatosCortosFilter")} aún.
            </p>
            <p className="text-zinc-400 text-xs font-sans">
              {t("exploreButton")}.
            </p>
          </motion.div>
        )}

        {/* ── CARRUSELES ── */}
        {isFiltered ? (
          // Con filtro activo — un solo carrusel con los resultados
          filteredBooks.length > 0 && (
            <Carousel
              title={lobbyFilter === "short"
                ? t("relatosCortosFilter")
                : t(cfg.tKey)
              }
              books={filteredBooks}

                ownedIds={ownedIds}
              />
          )
        ) : (
          // Sin filtro — carruseles organizados por tipo y género
          <>
            {/* Clásicos — carrusel especial dorado */}
            {classics.length > 0 && (
              <Carousel
                title={t("patrimonioLiterario")}
                books={classics}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Relatos cortos de autores */}
            {stories.length > 0 && (
              <Carousel title={t("relatosCortos")} books={stories} 
                ownedIds={ownedIds}
              />
            )}

            {/* Novelas de autores */}
            {novels.length > 0 && (
              <Carousel title={t("novelas")} books={novels} 
                ownedIds={ownedIds}
              />
            )}

            {/* Sagas */}
            {sagas.length > 0 && (
              <Carousel title={t("sagas")} books={sagas} 
                ownedIds={ownedIds}
              />
            )}

            {/* Clásicos de terror */}
            {classics.filter(b => b.genre === "terror").length > 0 && (
              <Carousel
                title={`${t("classicsOf")} ${t("genreTerror")}`}
                books={classics.filter(b => b.genre === "terror")}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Clásicos de misterio */}
            {classics.filter(b => b.genre === "misterio").length > 0 && (
              <Carousel
                title={`${t("classicsOf")} ${t("genreMisterio")}`}
                books={classics.filter(b => b.genre === "misterio")}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Clásicos de fantasía */}
            {classics.filter(b => b.genre === "fantasia").length > 0 && (
              <Carousel
                title={`${t("classicsOf")} ${t("genreFantasia")}`}
                books={classics.filter(b => b.genre === "fantasia")}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Clásicos de romance */}
            {classics.filter(b => b.genre === "romance").length > 0 && (
              <Carousel
                title={`${t("classicsOf")} ${t("genreRomance")}`}
                books={classics.filter(b => b.genre === "romance")}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Clásicos melancólicos */}
            {classics.filter(b => b.genre === "melancolico").length > 0 && (
              <Carousel
                title={`${t("classicsOf")} ${t("genreMelancolico")}`}
                books={classics.filter(b => b.genre === "melancolico")}
                accent="classic"

                ownedIds={ownedIds}
              />
            )}

            {/* Descubrimientos — libros con menos reads, ordenados al azar */}
            {hiddenGems.length > 0 && (
              <Carousel
                title={t("joyasOcultas")}
                books={hiddenGems}

                ownedIds={ownedIds}
              />
            )}

            {/* Todo el catálogo cuando hay poco contenido */}
            {classics.length === 0 && stories.length === 0 &&
             novels.length === 0  && sagas.length === 0 &&
             allBooks.length > 0  && (
              <Carousel title={t("destacados")} books={allBooks.slice(0, 12)} 
                ownedIds={ownedIds}
              />
            )}

            {/* ── CITA LITERARIA ── espacios entre carruseles */}
            {allBooks.length > 0 && (
              <LiteraryQuote />
            )}
          </>
        )}

        {hasNextPage && <div className="px-6 py-6 text-center"><button className="min-h-11 rounded-full border border-white/20 px-6 py-2 text-sm text-white" disabled={isFetchingNextPage} onClick={() => { void fetchNextPage() }}>{isFetchingNextPage ? "Cargando…" : "Explorar más libros"}</button></div>}
      </div>
    </Layout>
  )
}

// ── CARRUSEL ──────────────────────────────────────────────

// ── COMPONENTE CITA LITERARIA ─────────────────────────────
function LiteraryQuote() {
  const { cfg } = useGenre()
  const { settings } = useSettings()
  // Citas del idioma activo, con cascada de respaldo: idioma → español →
  // lista mínima garantizada. Nunca queda vacío (evita quote undefined).
  const FALLBACK = [{ text: "Un lector vive mil vidas antes de morir. El que nunca lee, solo vive una.", author: "George R.R. Martin" }]
  const langQuotes = LITERARY_QUOTES_I18N[settings.language]
  const esQuotes   = LITERARY_QUOTES_I18N["es"]
  const quotes = (Array.isArray(langQuotes) && langQuotes.length > 0) ? langQuotes
               : (Array.isArray(esQuotes) && esQuotes.length > 0)     ? esQuotes
               : FALLBACK
  const quote = quotes[Math.floor(Date.now() / 3600000) % quotes.length] || FALLBACK[0]

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.5 }}
      transition={{ duration: 0.7, ease: "easeOut" }}
      className="mx-4 my-8 py-8 px-6 text-center"
    >
      <motion.p
        className="text-zinc-400 text-xs tracking-[0.3em] uppercase font-sans mb-4"
        style={{ color: cfg.color + "55" }}
      >
        ✦
      </motion.p>
      <p className="font-display italic text-sm leading-relaxed mb-3"
        style={{ color: "rgba(255,255,255,0.65)" }}>
        &ldquo;{quote.text}&rdquo;
      </p>
      <p className="text-xs tracking-widest uppercase font-sans"
        style={{ color: "rgba(255,255,255,0.65)" }}>
        — {quote.author}
      </p>
    </motion.div>
  )
}


function Carousel({
  title, books, accent, ownedIds = new Set<string>()
}: {
  title:    string
  books:    Book[]
  accent?:  "classic" | "default"
  ownedIds?: Set<string>
}) {
  const isClassicCarousel = accent === "classic"
  const { t, settings } = useSettings()
  const [canPrevious, setCanPrevious] = useState(false)
  const [canNext, setCanNext] = useState(false)
  const presentations = useRef<Array<{ body: HTMLElement | null; light: HTMLElement | null; distance?: number; reduced?: boolean }>>([])

  // Carrusel verdaderamente infinito: si hay pocos libros, duplicamos el
  // catálogo para que Embla siempre tenga tarjetas de sobra y el giro sea
  // continuo, sin límite ni salto. Con muchos libros no se duplica.
  const displayBooks = useMemo(() => {
    if (books.length < 2 || books.length >= 7) return books
    const reps = Math.ceil(8 / books.length)
    return Array.from({ length: reps }).flatMap(() => books)
  }, [books])

  const startIdx = 0
  const [emblaRef, emblaApi] = useEmblaCarousel({
    align:         "center",
    dragFree:      true,
    containScroll: false,
    loop:          displayBooks.length > 3,
    startIndex:    startIdx,
    duration:      settings.reduceMotion ? 0 : 20,
  })

  // (El abanico ya no usa estado de React: applyOffsets escribe directo al DOM)

  const applyOffsets = useCallback(() => {
    if (!emblaApi) return
    const engine         = emblaApi.internalEngine()
    const scrollProgress = emblaApi.scrollProgress()
    const snaps          = emblaApi.scrollSnapList()
    const factor         = Math.max(1, snaps.length - 1)

    // Each loop correction belongs to just one slide.
    const corrections = new Map<number, number>()
    if (engine.options.loop) {
      for (const point of engine.slideLooper.loopPoints) {
        corrections.set(point.index, Math.sign(point.target()))
      }
    }

    // Embla owns the OUTER transform for loop corrections. Only style a child.
    const reduced = settings.reduceMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    for (let i = 0; i < presentations.current.length; i++) {
      const offset = ((snaps[i] ?? scrollProgress) - scrollProgress + (corrections.get(i) ?? 0)) * factor
      const view = presentations.current[i]
      // carouselPose saturates beyond four slides. Skip identical DOM writes.
      const distance = Math.min(4, Math.abs(offset))
      if (view.distance === distance && view.reduced === reduced) continue
      view.distance = distance
      view.reduced = reduced
      const pose = carouselPose(offset, reduced)
      const { body: node, light } = view
      if (!node) continue
      node.style.transform =
        `perspective(1000px) translateY(${-pose.lift}px) rotateY(${pose.rotate}deg) scale(${pose.scale})`
      node.style.opacity = String(pose.opacity)
      if (light) light.style.opacity = String(pose.light)
    }
  }, [emblaApi, settings.reduceMotion])

  useEffect(() => {
    if (!emblaApi) return
    const initialize = () => {
      presentations.current = emblaApi.slideNodes().map(node => ({ body: node.querySelector<HTMLElement>(".fan-presentation"), light: node.querySelector<HTMLElement>(".fan-glow") }))
      applyOffsets()
      updateButtons()
    }
    const updateButtons = () => { setCanPrevious(emblaApi.canScrollPrev()); setCanNext(emblaApi.canScrollNext()) }
    initialize()
    emblaApi.on("scroll", applyOffsets)
    emblaApi.on("reInit", initialize)
    emblaApi.on("select", updateButtons)
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    media.addEventListener("change", applyOffsets)
    return () => {
      emblaApi.off("scroll", applyOffsets)
      emblaApi.off("reInit", initialize)
      emblaApi.off("select", updateButtons)
      media.removeEventListener("change", applyOffsets)
    }
  }, [emblaApi, applyOffsets])

  if (!books.length) return null

  const genreGlow: Record<string, string> = {
    melancolico: "rgba(70,96,255,0.4)",
    terror:      "rgba(255,50,50,0.4)",
    fantasia:    "rgba(255,200,80,0.4)",
    misterio:    "rgba(160,120,255,0.4)",
    romance:     "rgba(255,120,200,0.4)",
    default:     "rgba(140,140,255,0.18)",
  }

  // Color del título según tipo de carrusel
  const titleColor = isClassicCarousel
    ? "rgba(255,210,100,0.7)"
    : "rgba(255,255,255,0.65)"

  return (
    <motion.section aria-label={title} aria-roledescription="carousel" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: settings.reduceMotion ? 0 : 0.4 }}>
      <div className="flex items-center gap-2 px-4 sm:px-6 mb-3 sm:mb-4">
        {isClassicCarousel && (
          <span className="text-xs" style={{ color: "rgba(255,210,100,0.6)" }}>✦</span>
        )}
        <h2
          className="text-xs sm:text-sm tracking-[0.16em] font-sans uppercase"
          style={{ color: titleColor }}
        >
          {title}
        </h2>
        {isClassicCarousel && (
          <div className="flex-1 h-px ml-2"
            style={{ background: "linear-gradient(to right, rgba(255,210,100,0.2), transparent)" }} />
        )}
        <div className="ml-auto flex gap-2 shrink-0">
          <button className="tq-carousel-control" aria-label={t("carouselPrevious")} disabled={!canPrevious} onClick={() => emblaApi?.scrollPrev(settings.reduceMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches)}><ChevronLeft size={17} /></button>
          <button className="tq-carousel-control" aria-label={t("carouselNext")} disabled={!canNext} onClick={() => emblaApi?.scrollNext(settings.reduceMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches)}><ChevronRight size={17} /></button>
        </div>
      </div>

      <div className="overflow-hidden" ref={emblaRef} style={{ touchAction: "pan-y pinch-zoom" }}>
        <div className="flex gap-3 sm:gap-5 pl-4 sm:pl-6 pr-12 sm:pr-20 py-7 sm:py-9">
          {displayBooks.map((book, index) => {
            const isOwn = ownedIds.has(String(book.id))
            // Posición inicial (primer pintado); después applyOffsets
            // escribe directo al DOM en cada scroll, sin re-render.
            const offset   = index - startIdx
            const pose = carouselPose(offset, settings.reduceMotion)
            const glow = isClassicCarousel
              ? "rgba(255,210,100,0.3)"
              : genreGlow[book.genre || "default"] || genreGlow.default

            return (
              <div
                key={`${book.id}-${index}`}
                className="fan-slide relative flex-[0_0_44%] sm:flex-[0_0_30%] md:flex-[0_0_17%]"
              >
                <div className="fan-presentation" style={{ transform: `perspective(1000px) translateY(${-pose.lift}px) rotateY(${pose.rotate}deg) scale(${pose.scale})`, opacity: pose.opacity, "--book-light": glow } as CSSProperties}>
                {/* Vaho de género — gradiente amplio sin blur (mismo humo, sin costo) */}
                <div
                  className="fan-glow absolute -inset-x-10 -top-8 bottom-3 -z-10 rounded-xl pointer-events-none"
                  style={{
                    opacity: pose.light,
                  }}
                />
                {isOwn
                  ? <OwnBookCard book={{ ...book, coverUrl: book.premiumCoverUrl || book.coverUrl }} />
                  : <BookCard {...(book as any)} coverUrl={coverFor(book)} />
                }
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </motion.section>
  )
}
