import QueryNotice from "@/components/QueryNotice"
import AccessibleDialog from "@/components/AccessibleDialog"
import ReadingSettings from "@/components/ReadingSettings"
import { accountStorage as localStorage, accountFetch as fetch } from "@/lib/account-context"
import { useParams, useLocation } from "wouter"
import { useBook, useBooks } from "@/hooks/use-books"
import { Loader2, ArrowLeft, Bookmark, BookmarkCheck, Pencil,
         ChevronLeft, ChevronRight, Volume2, VolumeX, BookOpen } from "lucide-react"
import { Component, lazy, Suspense, type ReactNode, memo, useState, useEffect, useRef, useCallback, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { useToast } from "@/hooks/use-toast"
import { motion, AnimatePresence } from "framer-motion"
import { genreConfigFor } from "@/context/GenreContext"
import { useSoundFX } from "@/hooks/useSoundFX"
import SupportInvite from "@/components/SupportInvite"
import AudiobookChapterControl from "@/components/AudiobookChapterControl"
import { pushStreak, pushProgress, pushSaveBook, pushUnsaveBook } from "@/lib/sync"
import { slimBook, saveOfflineContent, removeOfflineContent, getOfflineContent, OfflinePermissionError } from "@/lib/offline"
import { useAuth } from "@/hooks/useAuth"
import { useMusic } from "@/audio/MusicProvider"
import type { ChapterAudioAssignment } from "@/audio/catalog"
import { useReadingAttention } from "@/narrative/useReadingAttention"
import type { ExperienceProfileV1, NarrativeRuntimeState } from "@shared/narrative"
import { narrativeParagraphsFor, resolveNarrativeRegion } from "@shared/narrative-reader"
import type { MusicBrainAudioLayer, MusicBrainScoreV1 } from "@shared/music-brain"
import { FREE_SAVE_LIMIT, countsTowardLimit, countLimitedSaved } from "@/lib/library"
import {
  useSettings,
  LANGUAGE_META,
  READING_MODE_BG,
  READING_MODE_TEXT,
  READING_MODE_HEADER_BG,
  READING_MODE_HEADER_TEXT,
  FONT_SIZE_PX,
  LINE_SPACING_VALUE,
} from "@/context/SettingsContext"

interface DictionarySense {
  partOfSpeech: string
  definition: string
  example: string
}

interface DictionaryResult {
  word: string
  sourceLanguage: string
  targetLanguage: string
  definitionLanguage: string
  senses: DictionarySense[]
  translation: string
  source: string
  sourceUrl: string
}

function baseLanguage(value: string): string {
  return String(value || "es").trim().toLowerCase().replace(/_/g, "-").split("-", 1)[0]
}

function languageDirection(value: string): "ltr" | "rtl" {
  return baseLanguage(value) === "ar" ? "rtl" : "ltr"
}

function storedChapter(key: string): number {
  const value = Number(localStorage.getItem(key) || 0)
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

const CommentsSection = lazy(() => import("@/components/CommentsSection"))
const ReaderAudioMenu = lazy(() => import("@/components/ReaderAudioMenu"))

// Optional chunks may be absent from the offline cache. A failed download
// should leave the book, navigation and saved position usable.
class OptionalPanel extends Component<{ children: ReactNode; label: string }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (this.state.failed) return <span role="status" className="max-w-16 text-xs">{this.props.label}</span>
    return <Suspense fallback={null}>{this.props.children}</Suspense>
  }
}

function storedBooks(key: string): any[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]")
    return Array.isArray(value) ? value.filter(item => item?.id != null) : []
  } catch { return [] }
}

const ChapterText = memo(function ChapterText({ text }: { text: string }) {
  return <>{narrativeParagraphsFor(text).map((paragraph, index) => (
    <p key={index} data-tloque-paragraph={index} className="whitespace-pre-wrap mb-[1em] last:mb-0">
      {paragraph}
    </p>
  ))}</>
})

const ChapterOptions = memo(function ChapterOptions({ chapters }: { chapters: { title?: string }[] }) {
  return <>{chapters.map((chapter, index) => (
    <option key={index} value={index}>{index + 1}{chapter.title ? ` · ${chapter.title}` : ""}</option>
  ))}</>
})

export default function Reader() {
  const { bookId } = useParams<{ bookId: string }>()
  return <ReaderForBook key={bookId} />
}

function ReaderForBook() {
  const { bookId, chapterId } = useParams<{ bookId: string; chapterId: string }>()
  const [, setLocation] = useLocation()
  const { toast }       = useToast()
  const { play }        = useSoundFX()
  const { settings, t } = useSettings()
  const music = useMusic()

  const numericBookId = /^\d+$/.test(String(bookId)) ? Number(bookId) : null
  const { data: apiBook, isLoading: apiLoading, isError: bookError, refetch: retryBook } = useBook(numericBookId as number)
  const [localBook,     setLocalBook]     = useState<any>(null)
  const matchingLocalBook = localBook && String(localBook.id) === String(bookId) ? localBook : null
  const book = apiBook || (numericBookId === null || apiBook !== null ? matchingLocalBook : null)
  const availableChapterCount = Array.isArray(book?.chapters) && book.chapters.length
    ? book.chapters.length : book?.content ? 1 : 0
  const [isSaved,       setIsSaved]       = useState(false)
  const [isMine,        setIsMine]        = useState(false)
  const [showLibraryFull, setShowLibraryFull] = useState(false)
  const { user, isAdmin } = useAuth()
  const chapterNumber = Number(chapterId)
  const requestedChapter = /^\d+$/.test(String(chapterId)) && Number.isSafeInteger(chapterNumber)
    ? Math.max(0, chapterNumber - 1) : null
  const [chapterIndex, setChapterIndex] = useState(() => requestedChapter ?? storedChapter(`reading_chapter_${bookId}`))
  const activeChapter = Math.min(Math.max(0, chapterIndex), Math.max(0, availableChapterCount - 1))
  const [maxChapter,     setMaxChapter]     = useState(0)
  const [streakCelebration, setStreakCelebration] = useState<number | null>(null)
  const bookLangRef = useRef("es")
  // ── DICCIONARIO ──────────────────────────────────────
  const [dictWord,    setDictWord]    = useState<string | null>(null)
  const [dictResult,  setDictResult]  = useState<DictionaryResult | null>(null)
  const [dictLoading, setDictLoading] = useState(false)
  const dictRequestRef = useRef<AbortController | null>(null)
  const [showReadingSettings, setShowReadingSettings] = useState(false)
  const [headerVisible, setHeaderVisible] = useState(true)
  const headerShown = useRef(true)
  const showHeader = useCallback((visible: boolean) => {
    if (visible === headerShown.current) return
    headerShown.current = visible
    setHeaderVisible(visible)
  }, [])
  const [nearEnd, setNearEnd] = useState<number | null>(null)
  const showFooter = nearEnd === activeChapter && availableChapterCount > 0
  const ending = showFooter && activeChapter === availableChapterCount - 1
  const { data: allBooks } = useBooks("", ending)
  const totalWords = useMemo(() => {
    if (!ending) return 0
    const count = (text?: string) => text?.match(/\S+/g)?.length ?? 0
    return book.chapters?.reduce((n: number, ch: { content?: string }) => n + count(ch.content), 0) || count(book.content)
  }, [book, ending])

  const { data: soundtrackData } = useQuery<{ assignments: ChapterAudioAssignment[] }>({
    queryKey: ["/api/books/audio", numericBookId],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/books/${numericBookId}/audio`, { credentials: "include", signal })
      if (!res.ok) return { assignments: [] }
      return res.json()
    },
    enabled: numericBookId !== null,
  })
  const soundtrack = soundtrackData?.assignments.find(item => item.chapterIndex === activeChapter) || null

  const { data: experienceData } = useQuery<{ profile: ExperienceProfileV1 | null; musicBrain: MusicBrainScoreV1 | null; audioLayers: MusicBrainAudioLayer[] }>({
    queryKey: ["/api/books", numericBookId, "experience", activeChapter, book?.revision, book?.acquiredEditionId],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/books/${numericBookId}/experience/${activeChapter}?revision=${book?.revision ?? 0}`, { credentials: "include", signal })
      return response.ok ? response.json() : { profile: null, musicBrain: null, audioLayers: [] }
    },
    enabled: numericBookId !== null && !!book?.revision,
  })
  const chapterKey = `${bookId}:${activeChapter}`
  const { containerRef: directedTextRef, attention } = useReadingAttention(chapterKey, !!experienceData?.profile)
  const narrativeState = useRef<NarrativeRuntimeState>({ activeRegionId: null, lastProgress: 0 })

  useEffect(() => {
    narrativeState.current = { activeRegionId: null, lastProgress: 0 }
  }, [activeChapter, experienceData?.profile?.revision])

  useEffect(() => {
    music.loadExperience(experienceData?.musicBrain ?? null, experienceData?.audioLayers ?? [])
    return () => { music.loadExperience(null, []) }
  }, [experienceData?.musicBrain, experienceData?.audioLayers, music.loadExperience])

  useEffect(() => {
    if (soundtrack || experienceData?.musicBrain) return
    music.stop()
  }, [activeChapter, soundtrack?.assetId, experienceData?.musicBrain, music.stop])

  useEffect(() => {
    const profile = experienceData?.profile
    if (!profile) return
    const decision = resolveNarrativeRegion(
      profile,
      attention.progress,
      narrativeState.current,
      attention.confidence,
    )
    narrativeState.current = {
      activeRegionId: decision.region?.id ?? narrativeState.current.activeRegionId,
      lastProgress: attention.progress,
    }
    if (!decision.changed || !decision.region) return
    music.direct(
      decision.region.targetIntensity,
      decision.region.mood === "silence",
      decision.region.transition.preferredSeconds,
      decision.region.id,
    )
  }, [
    experienceData?.profile,
    attention.progress,
    attention.confidence,
    music.direct,
  ])

  useEffect(() => () => {
    music.duck(false)
    music.stop()
  }, [music.duck, music.stop])

  // ── LECTURA EN VOZ ALTA ──────────────────────────────
  const [isSpeaking,  setIsSpeaking]  = useState(false)
  const [ttsSupported]                = useState(() => "speechSynthesis" in window)
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)

  const scrollRef   = useRef<HTMLDivElement>(null)
  const lastScrollY = useRef(0)

  useEffect(() => {
    if (!bookId) return
    let active = true
    setLocalBook(null); setIsMine(false); setIsSaved(false)
    const authored = storedBooks("novareads_authored")
    const drafts = storedBooks("novareads_drafts")
    const saved = storedBooks("novareads_saved")
    const foundA   = authored.find((b: any) => String(b.id) === String(bookId))
    const foundD   = drafts.find((b: any)   => String(b.id) === String(bookId))
    const foundS   = saved.find((b: any)    => String(b.id) === String(bookId))

    if (foundA) { setLocalBook(foundA); setIsMine(true) }
    else if (foundD) { setLocalBook(foundD); setIsMine(true) }  // borradores = propios
    else if (foundS) {
      setLocalBook(foundS); setIsSaved(true)
      // Guardado "ligero": su contenido vive en IndexedDB — hidratarlo
      if (!foundS.chapters && !foundS.content) {
        getOfflineContent(bookId).then(c => {
          if (active && c && (c.chapters || c.content)) {
            setLocalBook({ ...foundS, chapters: c.chapters ?? undefined, content: c.content ?? undefined })
          }
        }).catch(() => { /* Metadata remains usable if storage is unavailable. */ })
      }
    }
    return () => { active = false }
  }, [bookId])

  useEffect(() => {
    if (!bookId) return
    setChapterIndex(requestedChapter ?? storedChapter(`reading_chapter_${bookId}`))
  }, [bookId, requestedChapter])

  // Detener voz al desmontar o cambiar capítulo
  useEffect(() => {
    return () => { window.speechSynthesis?.cancel() }
  }, [])

  useEffect(() => {
    window.speechSynthesis?.cancel()
    setIsSpeaking(false)
    music.duck(false)
  }, [activeChapter])

  useEffect(() => {
    if (!bookId || !book || String(book.id) !== String(bookId) || availableChapterCount <= 0) return
    localStorage.setItem(`reading_chapter_${bookId}`, String(activeChapter))
    // Rastrear el capítulo más lejano alcanzado (para bloquear comentarios atrás)
    const maxChapterKey = `reading_maxchapter_${bookId}`
    const nextMax = Math.min(availableChapterCount - 1, Math.max(maxChapter, storedChapter(maxChapterKey), activeChapter))
    if (localStorage.getItem(maxChapterKey) !== String(nextMax)) localStorage.setItem(maxChapterKey, String(nextMax))
    setMaxChapter(nextMax)
    // Respaldar el progreso en la nube (solo libros del servidor)
    if (numericBookId !== null) pushProgress(numericBookId, activeChapter, nextMax)
    // Guardar y reflejar el capítulo real en la URL para reanudar y compartir.
    const readingPath = `/read/${bookId}/${activeChapter + 1}`
    localStorage.setItem("lastReading", readingPath)
    if (window.location.pathname !== readingPath) {
      window.history.replaceState(null, "", readingPath)
    }
    // Actualizar racha de lectura al avanzar capítulo
    try {
      const today = new Date().toDateString()
      const raw   = localStorage.getItem("novareads_streak")
      if (!raw) {
        localStorage.setItem("novareads_streak", JSON.stringify({ days: 1, lastDate: today }))
        pushStreak(1, today)
      } else {
        const { days, lastDate } = JSON.parse(raw)
        if (lastDate !== today) {
          // Cálculo de "ayer" seguro ante cambios de horario (no resta milisegundos)
          const y = new Date()
          y.setDate(y.getDate() - 1)
          const yesterday = y.toDateString()
          const newDays   = lastDate === yesterday ? days + 1 : 1
          localStorage.setItem("novareads_streak",
            JSON.stringify({ days: newDays, lastDate: today }))
          pushStreak(newDays, today)

          const MILESTONES = [3, 7, 14, 30, 50, 100, 150, 200, 365]
          if (MILESTONES.includes(newDays)) {
            setStreakCelebration(newDays)
            play("streak_milestone")
            if (settings.haptics && "vibrate" in navigator) navigator.vibrate([20, 30, 20, 30, 45])
            setTimeout(() => setStreakCelebration(null), 3800)
          }
        }
      }
    } catch {}
  }, [activeChapter, bookId, book?.id, availableChapterCount])

  // ── BUSQUEDA EN WIKTIONARY ───────────────────────────
  const closeDictionary = useCallback(() => {
    dictRequestRef.current?.abort()
    dictRequestRef.current = null
    setDictWord(null)
    setDictResult(null)
    setDictLoading(false)
  }, [])

  useEffect(() => () => dictRequestRef.current?.abort(), [])

  const lookupWord = useCallback(async (word: string) => {
    // Solo letras — elimina signos de puntuación y números
    const cleaned = word.normalize("NFKC").replace(/[^\p{L}\p{M}'’-]/gu, "").trim()
    if (!cleaned || cleaned.length < 2) return
    setDictWord(word.trim())
    setDictResult(null)
    setDictLoading(true)
    dictRequestRef.current?.abort()
    const controller = new AbortController()
    dictRequestRef.current = controller
    try {
      // Proxy del servidor — busca en el idioma del LIBRO (no el de la interfaz)
      const lang   = bookLangRef.current || "es"
      const target = settings.language || "es"
      const params = new URLSearchParams({ lang, target })
      const res = await fetch(`/api/dictionary/${encodeURIComponent(cleaned)}?${params}`, {
        headers: { "Accept": "application/json" },
        signal: controller.signal,
      })
      if (res.ok) {
        const result = await res.json() as DictionaryResult
        const expected = baseLanguage(target)
        // Defensa adicional: una respuesta de otro idioma nunca llega a la UI.
        if (baseLanguage(result.targetLanguage) !== expected
            || baseLanguage(result.definitionLanguage) !== expected) {
          setDictResult({ ...result, senses: [], translation: "" })
        } else {
          setDictResult(result)
        }
        return
      }
    } catch (error) {
      if ((error as DOMException)?.name !== "AbortError") setDictResult(null)
    } finally {
      if (dictRequestRef.current === controller) {
        dictRequestRef.current = null
        setDictLoading(false)
      }
    }
  }, [settings.language])

  const progressRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [footerMarker, setFooterMarker] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!footerMarker || footerMarker.dataset.chapterKey !== chapterKey) return
    if (typeof IntersectionObserver === "undefined") {
      setNearEnd(activeChapter)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearEnd(activeChapter)
        observer.disconnect()
      }
    }, { root: scrollRef.current, rootMargin: "0px 0px 800px" })
    observer.observe(footerMarker)
    return () => observer.disconnect()
  }, [footerMarker, chapterKey, activeChapter])

  // Keep high-frequency progress updates outside the React tree. Only the header
  // changing visibility should re-render the controls during an ordinary scroll.
  useEffect(() => {
    const el = scrollRef.current
    const bar = progressRef.current
    if (!el || !bar) return
    el.scrollTop = 0
    bar.style.width = "0%"
    lastScrollY.current = 0
    showHeader(true)
    let frame = 0
    const update = () => {
      frame = 0
      const y = Math.max(0, el.scrollTop)
      const max = el.scrollHeight - el.clientHeight
      const delta = y - lastScrollY.current
      if (y < 40 || delta < -8) showHeader(true)
      else if (delta > 8 && y > 80) showHeader(false)
      if (Math.abs(delta) > 8 || y === 0) lastScrollY.current = y
      bar.style.width = `${max > 0 ? Math.min(100, y * 100 / max) : 0}%`
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null
    if (contentRef.current) resize?.observe(contentRef.current)
    resize?.observe(el)
    el.addEventListener("scroll", schedule, { passive: true })
    return () => {
      el.removeEventListener("scroll", schedule)
      if (frame) cancelAnimationFrame(frame)
      resize?.disconnect()
    }
  }, [activeChapter, !!book, showHeader])

  function changeChapter(newIndex: number) {
    if (newIndex === activeChapter || newIndex < 0 || newIndex >= availableChapterCount) return
    play("page_turn")
    setChapterIndex(newIndex)
  }

  // ── WEB SPEECH API ───────────────────────────────────
  function toggleSpeech(text: string) {
    if (!ttsSupported) return

    if (isSpeaking) {
      window.speechSynthesis.cancel()
      setIsSpeaking(false)
      music.duck(false)
      return
    }

    const utterance  = new SpeechSynthesisUtterance(text)
    utteranceRef.current = utterance

    const speechLocales: Record<string, string> = {
      es: "es-MX", en: "en-US", fr: "fr-FR", de: "de-DE", it: "it-IT", pt: "pt-BR",
      ru: "ru-RU", ja: "ja-JP", zh: "zh-CN", ar: "ar-SA", nl: "nl-NL", pl: "pl-PL",
      fi: "fi-FI", sv: "sv-SE", la: "la", el: "el-GR",
    }
    const bookLanguage = bookLangRef.current || "es"
    const speechLocale = speechLocales[bookLanguage] || bookLanguage
    const voices = window.speechSynthesis.getVoices()
    const matchingVoice = voices.find(voice => voice.lang.toLowerCase() === speechLocale.toLowerCase())
      || voices.find(voice => voice.lang.toLowerCase().startsWith(bookLanguage.toLowerCase()))
    if (matchingVoice) utterance.voice = matchingVoice

    utterance.lang  = speechLocale
    utterance.rate  = 0.92
    utterance.pitch = 1.0
    utterance.volume = 1.0

    utterance.onstart = () => { setIsSpeaking(true); music.duck(true) }
    utterance.onend   = () => { setIsSpeaking(false); music.duck(false) }
    utterance.onerror = () => { setIsSpeaking(false); music.duck(false) }

    window.speechSynthesis.speak(utterance)
  }

  async function toggleSave() {
    const currentBook = book
    if (!currentBook || isMine) return
    let saved = JSON.parse(localStorage.getItem("novareads_saved") || "[]")
    if (isSaved) {
      saved = saved.filter((b: any) => String(b.id) !== String(bookId))
      localStorage.setItem("novareads_saved", JSON.stringify(saved))
      setIsSaved(false)
      void removeOfflineContent(bookId!)
      if (numericBookId !== null) pushUnsaveBook(numericBookId)
      toast({ title: t("removedFromReadings") })
    } else {
      // Límite gratuito (clásicos, propios y admin no cuentan)
      if (!isAdmin && countsTowardLimit(currentBook, user?.id)) {
        if (countLimitedSaved(saved, user?.id) >= FREE_SAVE_LIMIT) {
          setShowLibraryFull(true)
          return
        }
      }
      try {
        const edition = await saveOfflineContent(bookId!, currentBook)
        saved.push({ ...slimBook(edition), isSaved: true })
        localStorage.setItem("novareads_saved", JSON.stringify(saved))
      } catch (error) {
        if (!(error instanceof OfflinePermissionError)) await removeOfflineContent(bookId!)
        toast({
          title: "No se pudo guardar offline",
          description: error instanceof OfflinePermissionError ? error.message : "Libera espacio del dispositivo y vuelve a intentarlo.",
        })
        return
      }
      setIsSaved(true)
      if (numericBookId !== null) pushSaveBook(numericBookId)
      toast({ title: t("tomeClaimed"), description: t("savedOffline") })
    }
  }


  // Mantener el idioma del libro actualizado para el diccionario
  useEffect(() => {
    bookLangRef.current = (book as any)?.originalLanguage || "es"
  }, [book])

  // Sugerencias al terminar — mismo autor primero, luego mismo género
  const endSuggestions = useMemo(() => {
    if (!ending || !book || !allBooks) return []
    const others = (allBooks as any[]).filter(b => String(b.id) !== String(bookId))
    const byAuthor = others.filter(b => b.author === book.author).slice(0, 2)
    const byGenre  = others
      .filter(b => b.genre === book.genre && b.author !== book.author)
      .sort(() => Math.random() - 0.5)
      .slice(0, 2 - byAuthor.length)
    return [...byAuthor, ...byGenre].slice(0, 3)
  }, [book, allBooks, bookId, ending])
  const isLoading = apiLoading && !book
  const gc        = genreConfigFor(book?.genre)

  // ── Valores desde settings ───────────────────────────
  const bgColor      = READING_MODE_BG[settings.readingMode]
  const textColor    = READING_MODE_TEXT[settings.readingMode]
  const headerBg     = READING_MODE_HEADER_BG[settings.readingMode]
  const headerText   = READING_MODE_HEADER_TEXT[settings.readingMode]
  const fontSizePx   = FONT_SIZE_PX[settings.fontSize]
  const lineHeight   = LINE_SPACING_VALUE[settings.lineSpacing]

  if (bookError && !book) return <main className="min-h-screen bg-zinc-950 p-5"><QueryNotice error onRetry={() => { void retryBook() }} /></main>

  if (isLoading) return (
    <div className="h-screen flex items-center justify-center" style={{ background: bgColor }}>
      <Loader2 className="animate-spin text-white/65 w-7 h-7" />
    </div>
  )

  if (!book) return (
    <div className="h-screen flex flex-col items-center justify-center gap-5 px-8 text-center"
      style={{ background: bgColor }}>
      <p className="text-sm font-sans" style={{ color: textColor + "80" }}>
        {t("manuscriptNotFound")}
      </p>
      <button onClick={() => setLocation("/")}
        className="text-xs underline font-sans" style={{ color: textColor + "50" }}>
        {t("backToHome")}
      </button>
    </div>
  )

  const chapters    = book.chapters?.length
    ? book.chapters
    : [{ title: "", content: book.content || "" }]
  const hasChapters = chapters.length > 1
  const cap         = chapters[activeChapter] || chapters[0]

  return (
    <div
      ref={scrollRef}
      data-testid="reader-scroll"
      className="overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
      style={{ height: "calc(100dvh - var(--tloque-top-inset, 0px))", background: bgColor, scrollBehavior: "auto",
               transition: "background 0.5s ease" }}
    >
      {/* ── CELEBRACIÓN DE HITO DE RACHA ── */}
      <AnimatePresence>
        {streakCelebration !== null && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            onClick={() => setStreakCelebration(null)}
            className="fixed inset-0 z-[300] flex items-center justify-center px-8"
            style={{ background: "radial-gradient(circle at 50% 45%, rgba(0,0,0,0.82), rgba(0,0,0,0.94))" }}
          >
            <div className="absolute inset-0 overflow-hidden pointer-events-none flex items-center justify-center">
              {[...Array(12)].map((_, i) => (
                <motion.div key={i} className="absolute origin-bottom"
                  style={{ width: 2, height: "45vh",
                    background: `linear-gradient(to top, ${gc.color}00, ${gc.color}55, ${gc.color}00)`,
                    rotate: `${i * 30}deg` }}
                  initial={{ opacity: 0, scaleY: 0 }}
                  animate={{ opacity: [0, 0.7, 0], scaleY: [0, 1, 1] }}
                  transition={{ duration: 2.2, delay: 0.1 + i * 0.03, ease: "easeOut" }} />
              ))}
            </div>
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              {[...Array(18)].map((_, i) => (
                <motion.div key={i} className="absolute rounded-full"
                  style={{ width: 3 + (i % 3), height: 3 + (i % 3), background: gc.color,
                    left: `${8 + (i * 5) % 84}%`, bottom: "30%", boxShadow: `0 0 8px ${gc.glow}` }}
                  initial={{ opacity: 0, y: 0 }}
                  animate={{ opacity: [0, 1, 0], y: [-20, -180 - (i % 4) * 40] }}
                  transition={{ duration: 1.8 + (i % 3) * 0.4, delay: 0.2 + i * 0.04, ease: "easeOut" }} />
              ))}
            </div>
            <motion.div
              initial={{ scale: 0.6, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.8, opacity: 0 }}
              transition={{ type: "spring", stiffness: 240, damping: 18, delay: 0.1 }}
              className="relative z-10 flex flex-col items-center text-center"
            >
              <motion.div animate={{ scale: [1, 1.12, 1] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
                className="text-6xl mb-2" style={{ filter: `drop-shadow(0 0 24px ${gc.glow})` }}>
                🔥
              </motion.div>
              <div className="font-display font-bold leading-none"
                style={{ fontSize: "64px", color: gc.color, textShadow: `0 0 40px ${gc.glow}` }}>
                {streakCelebration}
              </div>
              <p className="text-sm font-sans tracking-[0.2em] uppercase mt-2" style={{ color: gc.color + "cc" }}>
                {t("readingStreak")}
              </p>
              <p className="text-xs font-sans mt-4 max-w-[240px]" style={{ color: "rgba(255,255,255,0.55)" }}>
                {streakCelebration >= 100 ? t("streak100")
                  : streakCelebration >= 30 ? t("streak30")
                  : streakCelebration >= 7  ? t("streak7")
                  : t("streak3")}
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BARRA DE PROGRESO ── */}
      <div className="fixed top-0 left-0 right-0 z-[200] h-[2px]"
        style={{ background: "rgba(255,255,255,0.06)" }}>
        <div ref={progressRef}
          className="h-full rounded-full"
          data-testid="reader-progress"
          style={{
            width: "0%",
            background: `linear-gradient(to right, ${gc.glow}, ${gc.color})`,
            boxShadow:  `0 0 6px ${gc.glow}`,
          }}
        />
      </div>

      {/* ── HEADER ── */}
      <motion.div
        animate={{ y: headerVisible ? "0%" : "-110%" }}
        transition={{ type: "spring", stiffness: 220, damping: 26 }}
        className="fixed left-0 right-0 z-[150] flex items-center justify-between gap-1 px-2 sm:px-4 py-3"
        onFocusCapture={() => showHeader(true)}
        style={{
          top: "calc(var(--tloque-top-inset, 0px) + 2px + env(safe-area-inset-top))",
          background:     headerBg,
          borderBottom:   "1px solid rgba(255,255,255,0.05)",
          backdropFilter: "blur(24px)",
          transition:     "background 0.5s ease",
        }}
      >
        <button
          aria-label={t("backToSynopsis")}
          onClick={() => setLocation(`/book/${bookId}`)}
          className="grid min-h-11 min-w-11 place-items-center transition-colors"
          style={{ color: headerText }}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="flex flex-1 flex-col items-center min-w-0 px-1">
          <p
            className="text-xs tracking-[0.18em] uppercase font-sans truncate max-w-full"
            style={{ color: gc.color + "99" }}
          >
            {hasChapters ? (cap.title || `${t("chapter")} ${activeChapter + 1}`) : book.title}
          </p>
          {hasChapters && (
            <p className="text-xs font-sans mt-0.5 truncate max-w-full"
              style={{ color: headerText + "80" }}>
              {book.title}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button className="min-h-11 min-w-11 rounded-lg border border-current/30 px-2 text-base" style={{ color: headerText }} aria-label={t("sectionReading")} onClick={() => setShowReadingSettings(true)}>Aa</button>
          {(soundtrack || experienceData?.musicBrain || book?.spotifyLink) && <OptionalPanel label="Audio sin conexión"><ReaderAudioMenu bookId={bookId || "book"} soundtrack={soundtrack} musicBrain={experienceData?.musicBrain ?? null} audioLayers={experienceData?.audioLayers ?? []} spotifyLink={book?.spotifyLink || ""} accent={gc.color} iconColor={headerText} /></OptionalPanel>}
          {/* Botón de lectura en voz alta */}
          {ttsSupported && (
            <motion.button
              whileTap={{ scale: 0.9 }}
              aria-label={isSpeaking ? "Detener lectura en voz alta" : "Escuchar lectura en voz alta"}
              onClick={() => toggleSpeech(cap.content)}
              className="grid min-h-11 min-w-11 place-items-center transition-colors"
              style={{ color: isSpeaking ? gc.color : headerText }}
            >
              <AnimatePresence mode="wait">
                {isSpeaking ? (
                  <motion.div key="on"
                    initial={{ scale: 0.7 }} animate={{ scale: 1 }} exit={{ scale: 0.7 }}>
                    <motion.div
                      animate={{ scale: [1, 1.2, 1] }}
                      transition={{ duration: 1, repeat: Infinity }}>
                      <VolumeX className="w-4 h-4" />
                    </motion.div>
                  </motion.div>
                ) : (
                  <motion.div key="off"
                    initial={{ scale: 0.7 }} animate={{ scale: 1 }} exit={{ scale: 0.7 }}>
                    <Volume2 className="w-4 h-4" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.button>
          )}

          {isMine ? (
            <button
              aria-label={t("editStory")}
              onClick={() => setLocation(`/editor?id=${book.id}&status=published`)}
              className="grid min-h-11 min-w-11 place-items-center transition-colors"
              style={{ color: headerText }}
            >
              <Pencil className="w-4 h-4" />
            </button>
          ) : (
            <button onClick={toggleSave} aria-pressed={isSaved} aria-label={isSaved ? t("savedBook") : t("saveBook")} className="grid min-h-11 min-w-11 place-items-center transition-colors">
              <AnimatePresence mode="wait">
                {isSaved ? (
                  <motion.div key="s" initial={{scale:0.6}} animate={{scale:1}} exit={{scale:0.6}}>
                    <BookmarkCheck className="w-4 h-4" style={{ color: gc.color }} />
                  </motion.div>
                ) : (
                  <motion.div key="u" initial={{scale:0.6}} animate={{scale:1}} exit={{scale:0.6}}>
                    <Bookmark className="w-4 h-4" style={{ color: headerText }} />
                  </motion.div>
                )}
              </AnimatePresence>
            </button>
          )}
        </div>
      </motion.div>

      {/* ── CONTENIDO ── */}
      <div ref={contentRef} className="max-w-[660px] mx-auto px-5 sm:px-10 pb-40"
        style={{ paddingTop: "calc(5rem + env(safe-area-inset-top))" }}>

        {/* cabecera del libro */}
        <AnimatePresence>
          {activeChapter === 0 && (
            <motion.header
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0  }}
              exit={{    opacity: 0         }}
              className="mb-14 text-center"
            >
              <div className="w-10 h-px mx-auto mb-8 rounded-full"
                style={{ background: `linear-gradient(to right, transparent, ${gc.color}70, transparent)` }} />
              <h1
                className="font-display font-bold tracking-widest uppercase leading-tight mb-3"
                style={{
                  fontSize:   `${Math.round(fontSizePx * 1.35)}px`,
                  color:      textColor,
                  textShadow: `0 0 40px ${gc.glow}35`,
                  transition: "font-size 0.3s ease, color 0.5s ease",
                }}
              >
                {book.title}
              </h1>
              <p className="text-xs uppercase tracking-[0.25em] font-sans"
                style={{ color: textColor + "60" }}>
                {book.author}
              </p>
              <div className="w-10 h-px mx-auto mt-8 rounded-full"
                style={{ background: `linear-gradient(to right, transparent, ${gc.color}70, transparent)` }} />
            </motion.header>
          )}
        </AnimatePresence>

        {/* capítulo */}
        <AnimatePresence mode="wait">
          <motion.article
            key={activeChapter}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0  }}
            exit={{    opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
          >
            {hasChapters && cap.title && (
              <div className="mb-10 flex items-center gap-4">
                <div className="flex-1 h-px"
                  style={{ background: `linear-gradient(to right, ${gc.color}35, transparent)` }} />
                <h2 className="min-w-0 max-w-full text-center text-xs uppercase tracking-[0.22em] font-sans"
                  style={{ color: gc.color + "bb" }}>
                  {cap.title}
                </h2>
                <div className="flex-1 h-px"
                  style={{ background: `linear-gradient(to left, ${gc.color}35, transparent)` }} />
              </div>
            )}

            {numericBookId !== null && (
              <AudiobookChapterControl key={`${numericBookId}:${activeChapter}`} bookId={numericBookId} chapterIndex={activeChapter} accent={gc.color} />
            )}

            {/* Indicador de lectura activa */}
            {isSpeaking && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-6 flex items-center gap-2.5 px-3 py-2 rounded-xl"
                style={{
                  background: `${gc.glow}15`,
                  border:     `1px solid ${gc.color}25`,
                }}
              >
                <div className="flex gap-0.5 items-end h-4">
                  {[0,1,2,3].map(i => (
                    <motion.div key={i}
                      className="w-0.5 rounded-full"
                      style={{ background: gc.color }}
                      animate={{ height: ["4px","14px","6px","12px","4px"] }}
                      transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.15 }}
                    />
                  ))}
                </div>
                <span className="text-xs font-sans" style={{ color: gc.color + "cc" }}>
                  Leyendo en voz alta...
                </span>
                <button onClick={() => { window.speechSynthesis.cancel(); setIsSpeaking(false); music.duck(false) }}
                  className="ml-auto text-xs font-sans"
                  style={{ color: gc.color + "70" }}>
                  Detener
                </button>
              </motion.div>
            )}

            {/* TEXTO — seleccionable para diccionario, accesibilidad y traducción. */}
            <div
              ref={directedTextRef} data-chapter-key={chapterKey}
              className="font-serif"
              onDoubleClick={(e) => {
                const sel = window.getSelection()?.toString().trim()
                if (sel && sel.split(" ").length <= 3) {
                  lookupWord(sel)
                } else {
                  const node = document.caretRangeFromPoint?.(e.clientX, e.clientY)?.startContainer
                  const text = node?.nodeType === Node.TEXT_NODE ? node.textContent || "" : ""
                  const offset = document.caretRangeFromPoint?.(e.clientX, e.clientY)?.startOffset ?? -1
                  if (offset >= 0 && text) {
                    const left = text.slice(0, offset).match(/[a-zA-ZÀ-ɏ぀-鿿一-鿿]+$/)?.[0] || ""
                    const right = text.slice(offset).match(/^[a-zA-ZÀ-ɏ぀-鿿一-鿿]+/)?.[0] || ""
                    const word = (left + right).trim()
                    if (word) lookupWord(word)
                  }
                }
              }}
              style={{
                fontSize:      `${fontSizePx}px`,
                lineHeight:    lineHeight,
                letterSpacing: "0.012em",
                color:         textColor,
                transition:    "font-size 0.3s ease, line-height 0.3s ease, color 0.5s ease",
                userSelect:    "text",
                WebkitUserSelect: "text",
              }}
            >
              <ChapterText text={String(cap.content || "")} />
            </div>
            <div ref={setFooterMarker} data-chapter-key={chapterKey} aria-hidden="true" className="h-px" />

            {/* ornamento de fin */}
            <div className="mt-16 flex items-center justify-center gap-3">
              {[0, 1, 2].map(i => (
                <motion.div key={i}
                  animate={{ opacity: [0.15, 0.55, 0.15], scale: [0.8, 1, 0.8] }}
                  transition={{ duration: 2.8, repeat: Infinity, delay: i * 0.5 }}
                  className="w-1 h-1 rounded-full"
                  style={{ background: gc.color }}
                />
              ))}
            </div>
          </motion.article>
        </AnimatePresence>

        {/* ── NAVEGACIÓN ── */}
        {hasChapters && (
          <div className="mt-12 flex items-center justify-between gap-2">
            <motion.button
              whileTap={{ scale: 0.93 }}
              onClick={() => changeChapter(Math.max(0, activeChapter - 1))}
              disabled={activeChapter === 0}
              className="flex min-h-11 min-w-11 items-center justify-center gap-2 px-3 py-3 rounded-xl font-sans text-sm transition-all disabled:opacity-25"
              style={{
                background: settings.readingMode === "dawn"
                  ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.04)",
                border: settings.readingMode === "dawn"
                  ? "1px solid rgba(0,0,0,0.12)" : "1px solid rgba(255,255,255,0.07)",
                color:  textColor + "cc",
              }}
            >
              <ChevronLeft className="w-4 h-4" /> <span className="sr-only sm:not-sr-only">{t("prevChapter")}</span>
            </motion.button>

            <label className="relative flex min-h-[46px] min-w-0 flex-1 items-center justify-center rounded-xl border border-current/25 px-2 text-sm focus-within:ring-2" style={{ color: textColor }}>
              <span aria-hidden="true" className="truncate">{t("chapter")} {activeChapter + 1} / {chapters.length} ▾</span>
              <select data-testid="reader-chapter" aria-label={t("chapter")} value={activeChapter}
                onChange={event => changeChapter(Number(event.target.value))}
                className="absolute inset-0 h-full min-h-11 w-full cursor-pointer opacity-0 text-base">
                <ChapterOptions chapters={chapters} />
              </select>
            </label>

            <motion.button
              whileTap={{ scale: 0.93 }}
              onClick={() => changeChapter(Math.min(chapters.length - 1, activeChapter + 1))}
              disabled={activeChapter === chapters.length - 1}
              className="flex min-h-11 min-w-11 items-center justify-center gap-2 px-3 py-3 rounded-xl font-sans text-sm transition-all disabled:opacity-25"
              style={{
                background: `${gc.glow}18`,
                border:     `1px solid ${gc.color}30`,
                color:      gc.color,
              }}
            >
              <span className="sr-only sm:not-sr-only">{t("nextChapter")}</span> <ChevronRight className="w-4 h-4" />
            </motion.button>
          </div>
        )}

        {/* ── COMENTARIOS DEL CAPÍTULO ── */}
        {showFooter && numericBookId !== null && (
          <OptionalPanel label="Comentarios no disponibles en este momento.">
            <CommentsSection key={chapterKey}
              bookId={numericBookId}
              chapterIndex={activeChapter}
              locked={activeChapter < maxChapter}
              accentColor={gc.color}
              accentGlow={gc.glow}
              textColor={textColor}
            />
          </OptionalPanel>
        )}

        {/* ── INVITACIÓN DE APOYO (tercer capítulo) ── */}
        {numericBookId !== null && book?.authorId && !isMine
          && activeChapter === 2 && activeChapter !== chapters.length - 1 && (
          <SupportInvite
            bookId={numericBookId}
            authorName={book.author}
            moment="mid"
            accentColor={gc.color}
            accentGlow={gc.glow}
            textColor={textColor}
          />
        )}

        {/* ── INVITACIÓN DE APOYO (final de la lectura) ── */}
        {numericBookId !== null && book?.authorId && !isMine
          && activeChapter === chapters.length - 1 && (
          <SupportInvite
            bookId={numericBookId}
            authorName={book.author}
            moment="end"
            accentColor={gc.color}
            accentGlow={gc.glow}
            textColor={textColor}
          />
        )}

        {/* ── FIN ── */}
        {ending && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            onViewportEnter={() => {
              play("book_complete")
              if (settings.haptics && "vibrate" in navigator) navigator.vibrate([30, 40, 30, 40, 60])
            }}
            transition={{ duration: 0.6, ease: "easeOut" }}
            className="mt-16 mb-8 rounded-3xl overflow-hidden text-center"
            style={{
              background: `linear-gradient(160deg, ${gc.glow}14, rgba(0,0,0,0.7))`,
              border:     `1px solid ${gc.color}22`,
              boxShadow:  `0 0 60px ${gc.glow}15`,
            }}
          >
            {/* Partículas de celebración */}
            <div className="relative pt-10 pb-2 px-6">
              <div className="absolute inset-0 overflow-hidden pointer-events-none">
                {[...Array(8)].map((_, i) => (
                  <motion.div key={i}
                    className="absolute w-1 h-1 rounded-full"
                    style={{
                      background: gc.color,
                      left: `${15 + i * 10}%`,
                      top:  `${20 + (i % 3) * 25}%`,
                    }}
                    animate={{ opacity: [0, 0.7, 0], y: [0, -20, -40], scale: [0, 1.2, 0] }}
                    transition={{ duration: 2.5, delay: i * 0.2, repeat: Infinity, repeatDelay: 2 }}
                  />
                ))}
              </div>

              {/* Símbolo */}
              <motion.div
                animate={{ scale: [1, 1.08, 1], opacity: [0.7, 1, 0.7] }}
                transition={{ duration: 3, repeat: Infinity }}
                className="text-3xl mb-4"
                style={{ color: gc.color }}
              >
                ✦
              </motion.div>

              <p className="text-xs tracking-[0.35em] uppercase font-sans mb-3"
                style={{ color: gc.color + "77" }}>
                {t("finish")}
              </p>
              <button className="mb-4 rounded-full border border-current px-4 py-2 text-sm" onClick={event => {
                if (numericBookId !== null) pushProgress(numericBookId, activeChapter, activeChapter, true)
                event.currentTarget.textContent = "Lectura terminada ✓"
                event.currentTarget.disabled = true
              }}>Marcar lectura como terminada</button>

              <p className="text-sm font-sans leading-relaxed mb-1"
                style={{ color: textColor + "70" }}>
                {t("endOfBook")}
              </p>
              <p className="text-base font-display font-semibold italic mb-4"
                style={{ color: textColor + "cc" }}>
                {book.title}
              </p>

              {/* Estadísticas de lectura */}
              <div className="flex justify-center gap-6 mb-6">
                {(() => {
                  const totalW = totalWords
                  const mins = Math.max(1, Math.round(totalW / 200))
                  return (
                    <>
                      <div className="text-center">
                        <p className="text-lg font-display font-bold" style={{ color: gc.color }}>
                          {totalW.toLocaleString()}
                        </p>
                        <p className="text-xs uppercase tracking-widest font-sans"
                          style={{ color: gc.color + "60" }}>
                          {t("wordsLabel")}
                        </p>
                      </div>
                      <div className="w-px" style={{ background: gc.color + "20" }} />
                      <div className="text-center">
                        <p className="text-lg font-display font-bold" style={{ color: gc.color }}>
                          {mins < 60 ? `${mins}m` : `${Math.floor(mins/60)}h ${mins%60}m`}
                        </p>
                        <p className="text-xs uppercase tracking-widest font-sans"
                          style={{ color: gc.color + "60" }}>
                          {t("readingTime")}
                        </p>
                      </div>
                      {(book.chapters?.length || 0) > 1 && (
                        <>
                          <div className="w-px" style={{ background: gc.color + "20" }} />
                          <div className="text-center">
                            <p className="text-lg font-display font-bold" style={{ color: gc.color }}>
                              {book.chapters.length}
                            </p>
                            <p className="text-xs uppercase tracking-widest font-sans"
                              style={{ color: gc.color + "60" }}>
                              {t("chapters")}
                            </p>
                          </div>
                        </>
                      )}
                    </>
                  )
                })()}
              </div>

              {/* Sugerencias del mismo autor o género */}
              {endSuggestions.length > 0 && (
                <div className="px-4 pb-4 space-y-2 text-left">
                  <p className="text-xs tracking-[0.25em] uppercase font-sans mb-3"
                    style={{ color: gc.color + "66" }}>
                    {t("explore")}
                  </p>
                  {endSuggestions.map((s: any) => {
                    const sg = genreConfigFor(s.genre)
                    return (
                      <motion.button
                        key={s.id}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setLocation(`/book/${s.id}`)}
                        className="w-full flex items-center gap-3 p-3 rounded-xl text-left"
                        style={{
                          background: `linear-gradient(135deg, ${sg.bg}, rgba(0,0,0,0.5))`,
                          border:     `1px solid ${sg.color}22`,
                        }}
                      >
                        <div className="shrink-0 rounded-lg overflow-hidden"
                          style={{ width: 36, aspectRatio: "2/3", background: sg.bg }}>
                          {s.coverUrl
                            ? <img loading="lazy" src={s.coverUrl} className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center">
                                <BookOpen className="w-3 h-3" style={{ color: sg.color + "50" }} />
                              </div>
                          }
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-white text-xs font-sans font-medium line-clamp-1">
                            {s.title}
                          </p>
                          <p className="text-xs font-sans mt-0.5" style={{ color: sg.color + "77" }}>
                            {s.author}
                          </p>
                        </div>
                      </motion.button>
                    )
                  })}
                </div>
              )}

              {/* Botones */}
              <div className="flex flex-col gap-2.5 pb-8 px-2">
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setLocation("/")}
                  className="w-full py-3.5 rounded-2xl font-sans font-semibold text-sm"
                  style={{
                    background: `linear-gradient(135deg, ${gc.glow}cc, ${gc.color})`,
                    color:      "rgba(0,0,0,0.85)",
                    boxShadow:  `0 4px 20px ${gc.glow}40`,
                  }}
                >
                  {t("discoverMore")}
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  aria-label={t("backToSynopsis")}
          onClick={() => setLocation(`/book/${bookId}`)}
                  className="w-full py-3 rounded-2xl font-sans text-sm"
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    color:      textColor + "70",
                    border:     "1px solid rgba(255,255,255,0.08)",
                  }}
                >
                  {t("backToSynopsis")}
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}

      </div>

    <ReadingSettings open={showReadingSettings} onClose={() => setShowReadingSettings(false)} />
    <AccessibleDialog open={!!dictWord} onClose={closeDictionary} title={`${t("dictionary")}: ${dictWord || ""}`} sheet style={{ maxWidth: 448, background: "#0e0c14" }}>
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-8 h-1 rounded-full" style={{ background: "rgba(255,255,255,0.15)" }} />
            </div>
            <div className="px-6 pb-6 pt-2">
              <div className="flex items-start justify-between mb-3">
                <div className="min-w-0 flex-1 pe-3">
                  <h3
                    className="break-words font-display text-lg font-semibold text-white leading-tight"
                    dir={languageDirection(dictResult?.sourceLanguage || bookLangRef.current)}
                  >{dictWord}</h3>
                  <p className="text-xs uppercase tracking-widest font-sans mt-0.5" style={{ color: gc.color + "66" }}>
                    {t("dictionary")}
                  </p>
                </div>
                <button
                  onClick={closeDictionary}
                  className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                  style={{ background: "rgba(255,255,255,0.06)" }}
                  aria-label={t("closeAction")}
                >
                  <span className="text-zinc-400 text-sm leading-none">✕</span>
                </button>
              </div>
              <div
                className="min-h-[64px] max-h-[48dvh] overflow-y-auto overscroll-contain rounded-2xl px-4 py-3"
                aria-live="polite"
                style={{ background: `linear-gradient(135deg, ${gc.bg}, rgba(0,0,0,0.4))`, border: `1px solid ${gc.color}18` }}
              >
                {dictLoading ? (
                  <div className="flex items-center gap-2 min-h-10">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: gc.color + "80" }} />
                    <span className="text-zinc-400 text-sm font-sans">{t("searching")}...</span>
                  </div>
                ) : dictResult && (dictResult.senses.length > 0 || dictResult.translation) ? (
                  <div className="space-y-3" dir={LANGUAGE_META[settings.language].dir}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs uppercase tracking-wider px-2 py-1 rounded-full font-sans"
                        style={{ color: gc.color, background: `${gc.color}12`, border: `1px solid ${gc.color}24` }}>
                        {dictResult.sourceLanguage.toUpperCase()} → {dictResult.targetLanguage.toUpperCase()}
                      </span>
                      {dictResult.translation && (
                        <span className="text-sm font-sans font-semibold" style={{ color: textColor }}>
                          {dictResult.translation}
                        </span>
                      )}
                    </div>
                    {dictResult.senses.map((sense, index) => (
                      <div key={`${sense.definition}-${index}`} className="flex gap-2.5">
                        <span className="text-xs font-sans mt-0.5 tabular-nums" style={{ color: gc.color + "88" }}>
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          {sense.partOfSpeech && (
                            <p className="text-xs uppercase tracking-wider font-sans mb-0.5" style={{ color: gc.color + "99" }}>
                              {sense.partOfSpeech}
                            </p>
                          )}
                          <p className="text-sm font-sans leading-relaxed" style={{ color: textColor }}>
                            {sense.definition}
                          </p>
                          {sense.example && (
                            <p className="text-xs italic font-serif leading-relaxed mt-1" style={{ color: "rgba(255,255,255,0.65)" }}>
                              “{sense.example}”
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm font-sans leading-relaxed min-h-10 flex items-center"
                    style={{ color: "rgba(255,255,255,0.65)" }}>
                    {t("dictionaryUnavailable")}
                  </p>
                )}
              </div>
              <p className="text-xs text-zinc-400 font-sans text-center mt-2.5 tracking-wide">
                {dictResult?.source && dictResult.sourceUrl ? (
                  <a
                    href={dictResult.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center justify-center underline decoration-white/10 underline-offset-2 hover:text-zinc-400"
                  >
                    {t("dictionarySource")}: {dictResult.source.replace("wiktionary-", "Wiktionary · ")}
                  </a>
                ) : t("dictionarySourceHint")}
              </p>
            </div>

    </AccessibleDialog>

    {/* Modal: biblioteca gratuita llena */}
    <AnimatePresence>
      {showLibraryFull && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setShowLibraryFull(false)}
          className="fixed inset-0 z-[600] flex items-end sm:items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.8)", backdropFilter: "blur(6px)" }}
        >
          <motion.div
            initial={{ y: 40, opacity: 0, scale: 0.96 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl p-6"
            style={{ background: "rgba(18,18,24,0.99)", border: `1px solid ${gc.color}30` }}
          >
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-full" style={{ background: `${gc.glow}25` }}>
                <Bookmark className="w-4 h-4" style={{ color: gc.color }} />
              </div>
              <h2 className="text-base font-display font-bold text-white">{t("libraryFullTitle")}</h2>
            </div>
            <p className="text-[13px] font-sans leading-relaxed mb-3" style={{ color: "rgba(255,255,255,0.65)" }}>
              {t("libraryFullBefore")}<span style={{ color: gc.color }}>{FREE_SAVE_LIMIT}</span>{t("libraryFullAfter")}
            </p>
            <p className="text-xs font-sans leading-relaxed mb-5" style={{ color: "rgba(255,255,255,0.65)" }}>
              {t("libraryFullNote")}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowLibraryFull(false)}
                className="flex-1 py-3 rounded-xl text-sm font-sans"
                style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.7)" }}
              >
                {t("understood")}
              </button>
              <button
                onClick={() => { setShowLibraryFull(false); setLocation("/library") }}
                className="flex-1 py-3 rounded-xl text-sm font-sans font-semibold"
                style={{ background: `linear-gradient(135deg, ${gc.glow}cc, ${gc.color})`, color: "rgba(0,0,0,0.85)" }}
              >
                {t("viewMyLibrary")}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </div>
  )
}
