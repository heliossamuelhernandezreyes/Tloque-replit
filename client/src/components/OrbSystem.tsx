import { lastReadingPath } from "@shared/reading-place"
import { useToast } from "@/hooks/use-toast"
import { accountStorage as localStorage } from "@/lib/account-context"
import { lazy, Suspense, useState, useRef, useEffect, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react"
import { createPortal } from "react-dom"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"
import { useLocation } from "wouter"
import { Search, X, Flower2 } from "lucide-react"
import useOrbGestures from "../hooks/useOrbGestures"
import { useGenre } from "@/context/GenreContext"
import { useSettings } from "@/context/SettingsContext"
import VisualSlot, { useVisualEngine } from "@/visual/VisualEngine"
import { useSoundFX } from "@/hooks/useSoundFX"
import { useBooks } from "@/hooks/use-books"

const ConfigPanel = lazy(() => import("./ConfigPanel"))
const PulsoPanel = lazy(() => import("./PulsoPanel"))

function storedList(key: string): any[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]")
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

type BookSuggestion = {
  id: string | number
  title?: string
  author?: string
  genre?: string
  coverUrl?: string
}

// ─────────────────────────────────────────────────────────
// NÚCLEO GRAVITACIONAL — orbe central
// ─────────────────────────────────────────────────────────
function GravitationalCore({
  color, glow, pulse, pressed, searchMode, animated,
}: {
  color: string
  glow: string
  pulse: boolean
  pressed: boolean
  searchMode: boolean
  animated: boolean
}) {
  const energy = searchMode ? 1 : pressed ? 0.9 : pulse ? 0.82 : 0.54
  const style = {
    "--tq-orb-color": color,
    "--tq-orb-glow": glow,
    "--tq-orb-energy": energy,
  } as CSSProperties

  return (
    <div
      className={[
        "tq-black-hole",
        animated ? "tq-black-hole--live" : "",
        pressed ? "tq-black-hole--pressed" : "",
        searchMode ? "tq-black-hole--search" : "",
      ].filter(Boolean).join(" ")}
      style={style}
      aria-hidden="true"
    >
      <div className="tq-black-hole__ambient" />
      <div className="tq-black-hole__shell">
        <div className="tq-black-hole__disk tq-black-hole__disk--wide" />
        <div className="tq-black-hole__disk tq-black-hole__disk--tight" />
        <div className="tq-black-hole__photon" />
        <div className="tq-black-hole__abyss" />
        <div className="tq-black-hole__lens" />
        <div className="tq-black-hole__caustic" />
      </div>

      <div className="tq-black-hole__sparks">
        {Array.from({ length: 7 }, (_, index) => <i key={index} />)}
      </div>

      <AnimatePresence>
        {pressed && (
          <motion.svg
            className="tq-black-hole__progress"
            viewBox="0 0 76 76"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.circle
              cx="38" cy="38" r="35"
              fill="none"
              stroke={searchMode ? "#bfe7ff" : color}
              strokeWidth="1.25"
              strokeLinecap="round"
              transform="rotate(-90 38 38)"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={animated ? { duration: 1.4, ease: "linear" } : { duration: 0 }}
            />
          </motion.svg>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pulse && (
          <motion.div
            className="tq-black-hole__pulse"
            initial={{ opacity: 0.9, scale: 0.72 }}
            animate={{ opacity: 0, scale: 1.45 }}
            exit={{ opacity: 0 }}
            transition={{ duration: animated ? 0.5 : 0, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

// ─────────────────────────────────────────────────────────
// SELLO RÚNICO — orbe izquierdo (sin cambios)
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
// SIGILOS DE GÉNERO — un símbolo sutil por género, centrado en (17,17)
// ─────────────────────────────────────────────────────────
function GenreSigil({ genre, color, active }: { genre: string; color: string; active: boolean }) {
  const op   = active ? 0.95 : 0.5
  const fop  = active ? 0.8  : 0.4
  switch (genre) {
    case "melancolico":
      return (
        <path d="M17 11 C 19.4 14.5, 19.4 18, 17 20 C 14.6 18, 14.6 14.5, 17 11 Z"
          fill={color} fillOpacity={fop} stroke={color} strokeOpacity={op} strokeWidth="0.6" />
      )
    case "terror":
      return (
        <path d="M17 10.5 L 15 13.5 L 18 15.5 L 15.3 18 L 17.6 21.5"
          fill="none" stroke={color} strokeOpacity={op} strokeWidth="1.3"
          strokeLinecap="round" strokeLinejoin="round" />
      )
    case "fantasia":
      return (
        <path d="M17 9.8 L 18.2 15.8 L 24.2 17 L 18.2 18.2 L 17 24.2 L 15.8 18.2 L 9.8 17 L 15.8 15.8 Z"
          fill={color} fillOpacity={fop} stroke={color} strokeOpacity={op} strokeWidth="0.5"
          strokeLinejoin="round" />
      )
    case "misterio":
      return (
        <g fill={color} fillOpacity={fop} stroke={color} strokeOpacity={op} strokeWidth="0.5">
          <circle cx="17" cy="15" r="2.4" />
          <path d="M15.4 16.6 L 14.5 21 L 19.5 21 L 18.6 16.6 Z" strokeLinejoin="round" />
        </g>
      )
    case "romance":
      return (
        <path d="M13 21 C 15 14.5, 17 12.2, 17 12.2 C 17 12.2, 19 14.5, 21 21"
          fill="none" stroke={color} strokeOpacity={op} strokeWidth="1.2"
          strokeLinecap="round" strokeLinejoin="round" />
      )
    default:
      return null
  }
}

function RunicSeal({ color, glow, active, genre = "todos", animated }: { color: string; glow: string; active: boolean; genre?: string; animated: boolean }) {
  const hex = (r: number, cx = 17, cy = 17) =>
    Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI / 3) * i - Math.PI / 6
      return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`
    }).join(" ")
  const tri1 = (r: number, cx = 17, cy = 17) =>
    Array.from({ length: 3 }, (_, i) => {
      const a = (Math.PI * 2 / 3) * i - Math.PI / 2
      return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`
    }).join(" ")
  const tri2 = (r: number, cx = 17, cy = 17) =>
    Array.from({ length: 3 }, (_, i) => {
      const a = (Math.PI * 2 / 3) * i + Math.PI / 2
      return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`
    }).join(" ")
  return (
    <svg width="34" height="34" viewBox="0 0 34 34"
      className="pointer-events-none" style={{ overflow: "visible" }}>
      <defs>
        <radialGradient id="runeglow" cx="50%" cy="50%" r="50%">
          <stop offset="0%"   stopColor={glow} stopOpacity="0.5" />
          <stop offset="100%" stopColor={glow} stopOpacity="0.0" />
        </radialGradient>
        <filter id="runeblur"><feGaussianBlur stdDeviation="1.5" /></filter>
      </defs>
      <circle cx="17" cy="17" r="22" fill="url(#runeglow)" />
      <polygon points={hex(15)} fill="rgba(0,0,0,0.82)"
        stroke={color} strokeOpacity={active ? 0.7 : 0.3} strokeWidth="1" />
      <polygon points={hex(15)} fill="none"
        stroke={color} strokeOpacity={active ? 0.4 : 0.1} strokeWidth="2.5"
        filter="url(#runeblur)" />
      <motion.g
        animate={{ rotate: active && animated ? 360 : 0 }}
        transition={{ duration: 12, repeat: active && animated ? Infinity : 0, ease: "linear" }}
        style={{ transformOrigin: "17px 17px" }}>
        <polygon points={tri1(10)} fill="none"
          stroke={color} strokeOpacity={active ? 0.6 : 0.25} strokeWidth="0.8" />
        <polygon points={tri2(10)} fill="none"
          stroke={color} strokeOpacity={active ? 0.6 : 0.25} strokeWidth="0.8" />
      </motion.g>
      <circle cx="17" cy="17" r="5.5" fill="none"
        stroke={color} strokeOpacity={active ? 0.6 : 0.28} strokeWidth="0.7" />

      <AnimatePresence mode="wait">
        <motion.g key={genre}
          initial={{ opacity: 0, scale: 0.3 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.3 }}
          transition={{ type: "spring", stiffness: 300, damping: 20 }}
          style={{ transformOrigin: "17px 17px" }}>
          {genre === "todos" ? (
            <motion.circle cx="17" cy="17" r="2" fill={color}
              fillOpacity={active ? 0.9 : 0.5}
              animate={animated
                ? { r: [1.5, 2.5, 1.5], fillOpacity: active ? [0.7, 1, 0.7] : [0.3, 0.5, 0.3] }
                : { r: active ? 2.2 : 1.7, fillOpacity: active ? 0.85 : 0.4 }}
              transition={{ duration: 2.5, repeat: animated ? Infinity : 0, ease: "easeInOut" }} />
          ) : (
            <GenreSigil genre={genre} color={color} active={active} />
          )}
        </motion.g>
      </AnimatePresence>
      {Array.from({ length: 6 }, (_, i) => {
        const a = (Math.PI / 3) * i - Math.PI / 6
        return (
          <motion.circle key={i}
            cx={17 + 15 * Math.cos(a)} cy={17 + 15 * Math.sin(a)} r="1.2"
            fill={color} fillOpacity={active ? 0.8 : 0.3}
            animate={animated
              ? { fillOpacity: active ? [0.4, 0.9, 0.4] : [0.2, 0.4, 0.2] }
              : { fillOpacity: active ? 0.75 : 0.3 }}
            transition={{ duration: 2 + i * 0.3, repeat: animated ? Infinity : 0, ease: "easeInOut", delay: i * 0.15 }} />
        )
      })}
    </svg>
  )
}

// ─────────────────────────────────────────────────────────
// PRISMA DE LUZ — orbe derecho (sin cambios)
// ─────────────────────────────────────────────────────────
function PrismOrb({ color, glow, active, animated }: { color: string; glow: string; active: boolean; animated: boolean }) {
  const size = 34; const cx = size / 2; const cy = size / 2 + 1
  const v = [
    { x: cx,      y: cy - 14 },
    { x: cx - 13, y: cy + 8  },
    { x: cx + 13, y: cy + 8  },
  ]
  const pts = v.map(p => `${p.x},${p.y}`).join(" ")
  const mid = (a: {x:number,y:number}, b: {x:number,y:number}) =>
    ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 })
  const m01 = mid(v[0], v[1]); const m12 = mid(v[1], v[2]); const m20 = mid(v[2], v[0])
  const innerPts = `${m01.x},${m01.y} ${m12.x},${m12.y} ${m20.x},${m20.y}`
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}
      className="pointer-events-none" style={{ overflow: "visible" }}>
      <defs>
        <radialGradient id="prismglow" cx="50%" cy="60%" r="50%">
          <stop offset="0%"   stopColor={glow} stopOpacity="0.5" />
          <stop offset="100%" stopColor={glow} stopOpacity="0.0" />
        </radialGradient>
        <filter id="prismblur"><feGaussianBlur stdDeviation="1.5" /></filter>
        <linearGradient id="prismface" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%"   stopColor={color} stopOpacity={active ? "0.25" : "0.08"} />
          <stop offset="100%" stopColor="black" stopOpacity="0.8" />
        </linearGradient>
      </defs>
      <polygon points={pts} fill="url(#prismglow)"
        transform={`scale(1.6) translate(-${cx*0.3},-${cy*0.3})`} />
      <polygon points={pts} fill="none"
        stroke={color} strokeOpacity={active ? 0.45 : 0.12} strokeWidth="3"
        filter="url(#prismblur)" />
      <polygon points={pts} fill="url(#prismface)"
        stroke={color} strokeOpacity={active ? 0.75 : 0.3} strokeWidth="1" />
      <polygon points={innerPts} fill="none"
        stroke={color} strokeOpacity={active ? 0.55 : 0.2} strokeWidth="0.7" />
      {v.map((vtx, i) => (
        <motion.line key={i} x1={cx} y1={cy+1} x2={vtx.x} y2={vtx.y}
          stroke={color} strokeOpacity={active ? 0.35 : 0.1}
          strokeWidth="0.6" strokeDasharray="1.5 2"
          animate={animated
            ? { strokeOpacity: active ? [0.2, 0.45, 0.2] : [0.05, 0.15, 0.05] }
            : { strokeOpacity: active ? 0.35 : 0.1 }}
          transition={{ duration: 2 + i * 0.4, repeat: animated ? Infinity : 0, ease: "easeInOut", delay: i * 0.3 }} />
      ))}
      <motion.circle cx={cx} cy={cy+1} r={active ? 2.5 : 1.8}
        fill={color} fillOpacity={active ? 0.95 : 0.45}
        animate={animated
          ? { r: active ? [2, 3.2, 2] : [1.5, 2, 1.5],
              fillOpacity: active ? [0.7, 1, 0.7] : [0.3, 0.5, 0.3] }
          : { r: active ? 2.6 : 1.8, fillOpacity: active ? 0.85 : 0.4 }}
        transition={{ duration: 2, repeat: animated ? Infinity : 0, ease: "easeInOut" }} />
      {v.map((vtx, i) => (
        <motion.circle key={i} cx={vtx.x} cy={vtx.y} r="1.3"
          fill={color} fillOpacity={active ? 0.8 : 0.3}
          animate={animated
            ? { fillOpacity: active ? [0.5, 0.9, 0.5] : [0.15, 0.35, 0.15] }
            : { fillOpacity: active ? 0.75 : 0.28 }}
          transition={{ duration: 1.8 + i * 0.35, repeat: animated ? Infinity : 0, ease: "easeInOut", delay: i * 0.2 }} />
      ))}
      <AnimatePresence>
        {active && (
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.line x1={cx} y1={cy+1} x2={cx} y2={cy+22}
              stroke={color} strokeWidth="1"
              animate={animated ? { strokeOpacity: [0.0, 0.4, 0.0] } : { strokeOpacity: 0.25 }}
              transition={{ duration: 2.5, repeat: animated ? Infinity : 0, ease: "easeInOut" }} />
          </motion.g>
        )}
      </AnimatePresence>
    </svg>
  )
}

// ─────────────────────────────────────────────────────────
// SISTEMA DE ORBES
// ─────────────────────────────────────────────────────────
export default function OrbSystem() {
  const systemReduced = useReducedMotion()
  const { theme: orbTheme } = useVisualEngine()
  const [location, setLocation] = useLocation()
  const { activeGenre, lobbyFilter, cfg, cycleGenre, resetGenre, toggleFilter } = useGenre()
  const { t, settings } = useSettings()
  const { play } = useSoundFX()

  const [searchMode,      setSearchMode]      = useState(false)
  const { data: catalog } = useBooks("", searchMode)
  const [query,           setQuery]           = useState("")
  const [suggestions,     setSuggestions]     = useState<BookSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [showLabel,       setShowLabel]       = useState(false)
  const [orbPulse,        setOrbPulse]        = useState(false)
  const [centralPressed,  setCentralPressed]  = useState(false)
  const [showConfig,      setShowConfig]      = useState(false)
  const [showPulso,       setShowPulso]       = useState(false)
  const [documentVisible, setDocumentVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState !== "hidden"
  )

  const labelTimer    = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pulseTimer    = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusTimer    = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inputRef      = useRef<HTMLInputElement>(null)

  // Para el hold largo del buscador: cuando searchMode está activo,
  // rastreamos un press prolongado directamente
  const searchHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchPressStart = useRef<number>(0)

  useEffect(() => {
    setSearchMode(false)
    setQuery("")
    setSuggestions([])
    setShowSuggestions(false)
    setCentralPressed(false)
  }, [location])

  useEffect(() => () => {
    if (labelTimer.current) clearTimeout(labelTimer.current)
    if (pulseTimer.current) clearTimeout(pulseTimer.current)
    if (focusTimer.current) clearTimeout(focusTimer.current)
    if (searchHoldTimer.current) clearTimeout(searchHoldTimer.current)
  }, [])

  useEffect(() => {
    const onVisibility = () => setDocumentVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [])

  // Sugerencias en tiempo real
  useEffect(() => {
    const q = query.toLowerCase().trim()
    if (!q || q.length < 2) { setSuggestions([]); setShowSuggestions(false); return }
    const authored = storedList("novareads_authored")
    const saved    = storedList("novareads_saved")
    const seenIds  = new Set<string>()
    const allLocal = [...authored, ...saved, ...(catalog ?? [])].filter((b: any) => {
      const key = String(b.id)
      if (seenIds.has(key)) return false
      seenIds.add(key); return true
    })
    const results = allLocal
      .filter((b: any) =>
        b.title?.toLowerCase().includes(q)  ||
        b.author?.toLowerCase().includes(q) ||
        b.genre?.toLowerCase().includes(q)
      ).slice(0, 5)
    setSuggestions(results)
    setShowSuggestions(results.length > 0)
  }, [query, catalog])

  function triggerLabel() {
    if (labelTimer.current) clearTimeout(labelTimer.current)
    setShowLabel(true)
    labelTimer.current = setTimeout(() => setShowLabel(false), 2000)
  }

  function flashOrb() {
    if (pulseTimer.current) clearTimeout(pulseTimer.current)
    setOrbPulse(true)
    pulseTimer.current = setTimeout(() => {
      setOrbPulse(false)
      pulseTimer.current = null
    }, 420)
  }

  function vibrate(pattern: number | number[]) {
    if (!settings.haptics || typeof navigator === "undefined" || !("vibrate" in navigator)) return
    navigator.vibrate(pattern)
  }

  function handleCycleGenre() {
    cycleGenre(); triggerLabel(); play("genre_cycle", activeGenre)
    if (location !== "/") setLocation("/")
  }

  function handleResetGenre() {
    resetGenre(); triggerLabel(); play("genre_reset")
    if (location !== "/") setLocation("/")
  }

  useEffect(() => {
    const patterns: Record<string, number[]> = {
      melancolico: [40, 60, 30],
      terror:      [15, 25, 15],
      fantasia:    [10, 20, 10, 20, 25],
      misterio:    [30, 50],
      romance:     [50],
      todos:       [],
    }
    const pat = patterns[activeGenre]
    if (pat && pat.length) vibrate(pat)
  }, [activeGenre, settings.haptics])

  function closeSearch() {
    setSearchMode(false); setQuery(""); setSuggestions([]); setShowSuggestions(false)
  }

  useEffect(() => {
    const search = () => { setSearchMode(true); setTimeout(() => inputRef.current?.focus(), 120) }
    const config = () => setShowConfig(true)
    window.addEventListener("tloque:search-open", search)
    window.addEventListener("tloque:settings-open", config)
    return () => { window.removeEventListener("tloque:search-open", search); window.removeEventListener("tloque:settings-open", config) }
  }, [])

  // Historia aleatoria — todos los libros disponibles
  // Incluye los del servidor desde el caché de React Query
  function goToRandomBook() {
    const authored = storedList("novareads_authored")
    const saved    = storedList("novareads_saved")
    const all      = [...authored, ...saved, ...(catalog ?? [])]
    const seen     = new Set<string>()
    const unique   = all.filter((b: any) => {
      const k = String(b.id); if (seen.has(k)) return false; seen.add(k); return true
    })
    if (unique.length === 0) return
    const pick = unique[Math.floor(Math.random() * unique.length)]
    play("navigate")
    vibrate([18, 10, 18])
    flashOrb()
    closeSearch()
    setLocation(`/book/${pick.id}`)
  }

  // ── Gestos del orbe central ──────────────────────────────
  // Cuando el buscador ESTÁ arriba: presionar 1.4s = historia aleatoria.
  function onCentralDown() {
    if (!searchMode) return
    searchPressStart.current = Date.now()
    searchHoldTimer.current = setTimeout(() => {
      goToRandomBook()
    }, 1400)
  }

  function onCentralUp() {
    if (!searchMode) return
    if (searchHoldTimer.current) {
      clearTimeout(searchHoldTimer.current)
      searchHoldTimer.current = null
    }
    // Si el press fue corto y el buscador está arriba → cerrar buscador
    const dur = Date.now() - searchPressStart.current
    if (dur < 300) {
      closeSearch()
      play("navigate")
    }
  }

  const central = useOrbGestures({
    tap: () => {
      // Solo se activa cuando searchMode es false (el handler de onCentralDown/Up maneja el caso searchMode=true)
      if (searchMode) return
      flashOrb(); play("navigate")
      vibrate(10)
      setLocation(location === "/" ? "/library" : "/")
    },
    holdShort: () => {
      // Abrir buscador — el orbe sube
      play("orb_hold")
      vibrate([15, 10, 15])
      setSearchMode(true)
      if (focusTimer.current) clearTimeout(focusTimer.current)
      focusTimer.current = setTimeout(() => {
        inputRef.current?.focus()
        focusTimer.current = null
      }, 120)
    },
    holdLong: () => {
      // Historia aleatoria cuando el buscador NO está activo
      // (si está activo lo maneja onCentralDown)
      if (searchMode) return
      goToRandomBook()
    },
    doubleTap: () => {},
  })

  const diamond = useOrbGestures({
    tap:       handleCycleGenre,
    doubleTap: handleResetGenre,
    holdShort: () => {
      play("orb_hold")
      vibrate([12, 8, 12])
      setShowConfig(true)
    },
    holdLong: () => {},
  })

  const { toast } = useToast()
  const prismHint = settings.language === "es"
    ? "Doble toque para retomar la última lectura. Mantén pulsado para abrir Tu Pulso."
    : "Double-tap to resume your last reading. Hold for Your Pulse."
  const triangle = useOrbGestures({
    exclusiveDoubleTap: true,
    tap: () => {
      toggleFilter(); play("orb_tap")
      vibrate(8)
      if (location !== "/") setLocation("/")
    },
    doubleTap: () => {
      const last = lastReadingPath(localStorage)
      if (!last) {
        toast({ title: settings.language === "es" ? "Todavía no has empezado una lectura en este dispositivo." : "No recent reading on this device." })
        return
      }
      play("navigate")
      vibrate(8)
      setLocation(last)
    },
    holdShort: () => {
      play("orb_tap")
      vibrate([12, 8, 12])
      setShowPulso(true)
    },
    holdLong: () => {},  // sin función por ahora
  })

  function doSearch() {
    if (!query.trim()) return
    play("navigate")
    setLocation(`/library?search=${encodeURIComponent(query.trim())}`)
    closeSearch()
  }

  function goToBook(id: string | number) {
    play("navigate"); setLocation(`/book/${id}`); closeSearch()
  }

  const filterActive = lobbyFilter === "short"
  const animated = documentVisible && !settings.reduceMotion && !systemReduced

  const dockTransition = animated
    ? { type: "spring" as const, stiffness: 240, damping: 25, mass: 0.75 }
    : { duration: 0 }

  // ── Merge gestures del orbe central con handlers de searchMode ──
  const centralProps = {
    ...central,
    onPointerDown: (e: ReactPointerEvent) => {
      setCentralPressed(true)
      central.onPointerDown(e)
      onCentralDown()
    },
    onPointerMove: central.onPointerMove,
    onPointerUp: (e: ReactPointerEvent) => {
      central.onPointerUp(e)
      setCentralPressed(false)
      onCentralUp()
    },
    onPointerLeave: (e: ReactPointerEvent) => {
      const captured = e.currentTarget.hasPointerCapture?.(e.pointerId) || false
      central.onPointerLeave(e)
      if (!captured) {
        setCentralPressed(false)
        if (searchHoldTimer.current) { clearTimeout(searchHoldTimer.current); searchHoldTimer.current = null }
      }
    },
    onPointerCancel: (e: ReactPointerEvent) => {
      central.onPointerCancel(e)
      setCentralPressed(false)
      if (searchHoldTimer.current) { clearTimeout(searchHoldTimer.current); searchHoldTimer.current = null }
    },
  }

  return (
    <>
    <div className="tloque-orb-dock fixed left-0 right-0 flex justify-center z-[120] select-none pointer-events-none">
      <div className="relative flex items-center justify-center pointer-events-auto">

        {/* ── ETIQUETA FLOTANTE ── */}
        <AnimatePresence mode="wait">
          {showLabel && (
            <motion.div key="genre-label"
              initial={{ opacity: 0, y: 12, scale: 0.8 }}
              animate={{ opacity: 1, y: 0,  scale: 1   }}
              exit={{    opacity: 0, y: -6,  scale: 0.9 }}
              transition={{ type: "spring", stiffness: 280, damping: 24 }}
              className="absolute -top-11 left-1/2 -translate-x-1/2 whitespace-nowrap pointer-events-none"
            >
              <span className="inline-block px-3 py-1 rounded-full text-xs tracking-[0.2em] uppercase font-medium font-sans"
                style={{
                  background:     cfg.bg,
                  color:          cfg.color,
                  border:         `1px solid ${cfg.glow}50`,
                  boxShadow:      `0 0 16px ${cfg.glow}40`,
                  backdropFilter: "blur(12px)",
                }}>
                {t(cfg.tKey)}
              </span>
            </motion.div>
          )}
          {filterActive && !showLabel && (
            <motion.div key="filter-label"
              initial={{ opacity: 0, y: 12, scale: 0.8 }}
              animate={{ opacity: 1, y: 0,  scale: 1   }}
              exit={{    opacity: 0, y: -6,  scale: 0.9 }}
              transition={{ type: "spring", stiffness: 280, damping: 24 }}
              className="absolute -top-11 left-1/2 -translate-x-1/2 whitespace-nowrap pointer-events-none"
            >
              <span className="inline-block px-3 py-1 rounded-full text-xs tracking-[0.2em] uppercase font-medium font-sans"
                style={{
                  background:     "rgba(255,255,255,0.07)",
                  color:          "rgba(255,255,255,0.55)",
                  border:         "1px solid rgba(255,255,255,0.18)",
                  backdropFilter: "blur(12px)",
                }}>
                {t("soloRelatos")}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── ORBE IZQUIERDO — SELLO RÚNICO ── */}
        <motion.button
          {...diamond}
          animate={{ x: -72, y: searchMode ? -85 : 0 }}
          transition={dockTransition}
          whileHover={{ scale: 1.05 }}
          whileFocus={{ scale: 1.05 }}
          whileTap={{ scale: 0.78 }}
          className="absolute flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-white/35"
          style={{ width: 48, height: 48, touchAction: "none", willChange: searchMode ? "transform" : "auto" }}
          aria-label={t("genre")}
          aria-pressed={activeGenre !== "todos"}
        >
          <RunicSeal
            color={cfg.color}
            glow={cfg.glow}
            active={activeGenre !== "todos"}
            genre={activeGenre}
            animated={animated && activeGenre !== "todos"}
          />
        </motion.button>

        {/* ── ORBE DERECHO — PRISMA ── */}
        <motion.button
          {...triangle}
          animate={{ x: 72, y: searchMode ? -85 : 0 }}
          transition={dockTransition}
          whileHover={{ scale: 1.05 }}
          whileFocus={{ scale: 1.05 }}
          whileTap={{ scale: 0.78 }}
          className="absolute flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-white/35"
          style={{ width: 48, height: 48, touchAction: "none", willChange: searchMode ? "transform" : "auto" }}
          data-testid="orb-right"
          title={prismHint}
          aria-description={prismHint}
          aria-keyshortcuts="Shift+Enter"
          aria-label={t("onlyStories")}
          aria-pressed={filterActive}
        >
          <PrismOrb
            color={cfg.color}
            glow={cfg.glow}
            active={filterActive}
            animated={animated && filterActive}
          />
        </motion.button>

        {/* ── ORBE CENTRAL — NÚCLEO GRAVITACIONAL ── */}
        <motion.button
          {...centralProps}
          animate={{ y: searchMode ? "-38dvh" : 0, scale: searchMode ? 1.1 : 1 }}
          transition={dockTransition}
          whileHover={{ scale: searchMode ? 1.12 : 1.04 }}
          whileFocus={{ scale: searchMode ? 1.12 : 1.04 }}
          whileTap={{ scale: searchMode ? 1.02 : 0.94 }}
          className="relative flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-white/35"
          style={{ width: 76, height: 76, touchAction: "none", willChange: searchMode ? "transform" : "auto" }}
          aria-label={location === "/" ? t("library") : t("lobby")}
          aria-expanded={searchMode}
        >
          <VisualSlot className={`tq-orb-visual ${orbTheme === "fluorescent-rose" ? "tq-orb-rose" : ""}`} priority={20}
            options={{ kind: "orb", color: cfg.color, theme: orbTheme, active: searchMode, pressed: centralPressed, pulse: orbPulse }}>
          {orbTheme === "fluorescent-rose" ? <Flower2 size={54} strokeWidth={1.25} style={{ color: "#ff5dad", filter: "drop-shadow(0 0 9px #ff2c9680)" }} aria-hidden="true" /> : <GravitationalCore
            color={cfg.color}
            glow={cfg.glow}
            pulse={orbPulse}
            pressed={centralPressed}
            searchMode={searchMode}
            animated={animated}
          />}
          </VisualSlot>
          {centralPressed && <svg className="tq-orb-progress" viewBox="0 0 76 76" aria-hidden="true"><motion.circle cx="38" cy="38" r="35" fill="none" stroke={orbTheme === "fluorescent-rose" ? "#ff9fdb" : cfg.color} strokeWidth="1.25" transform="rotate(-90 38 38)" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: animated ? 1.4 : 0, ease: "linear" }} /></svg>}
        </motion.button>

        {/* ── BUSCADOR — portal al body, centrado con margin auto ── */}
        {searchMode && createPortal(
          <AnimatePresence>
            <motion.div
              initial={{ opacity: 0, y: 16, scale: 0.92 }}
              animate={{ opacity: 1, y: 0,  scale: 1    }}
              exit={{    opacity: 0, y: 16,  scale: 0.92 }}
              transition={{ type: "spring", stiffness: 240, damping: 26 }}
              style={{
                position:       "fixed",
                bottom:         "17dvh",
                left:           0,
                right:          0,
                display:        "flex",
                justifyContent: "center",
                zIndex:         300,
                pointerEvents:  "none",
              }}
            >
              {/* El ancho y contenido real — pointer events activados solo aquí */}
              <div style={{ width: "min(88vw, 320px)", pointerEvents: "auto" }}>
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl"
                  style={{
                    background:     "rgba(6,6,10,0.92)",
                    border:         `1px solid ${cfg.color}45`,
                    boxShadow:      `0 4px 32px rgba(0,0,0,0.7), 0 0 24px ${cfg.glow}30`,
                    backdropFilter: "blur(16px)",
                  }}
                >
                  <Search className="w-3.5 h-3.5 shrink-0" style={{ color: cfg.color }} />
                  <input
                    ref={inputRef}
                    autoFocus
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === "Enter")  doSearch()
                      if (e.key === "Escape") closeSearch()
                    }}
                    placeholder={t("search")}
                    className="min-w-0 flex-1 bg-transparent text-white text-sm outline-none placeholder:text-zinc-400 font-sans"
                  />
                  <AnimatePresence>
                    {query.trim() ? (
                      <motion.button key="search-btn"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        onClick={doSearch}
                        className="min-h-11 shrink-0 rounded-full px-3 text-xs font-semibold font-sans"
                        style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.color}40` }}
                      >
                        {t("searchAction")}
                      </motion.button>
                    ) : (
                      <motion.button key="close-btn"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        onClick={closeSearch}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                        style={{ color: "rgba(255,255,255,0.65)" }}
                        aria-label={t("closeAction")}
                      >
                        <X className="w-3 h-3" />
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>

                {/* Sugerencias */}
                <AnimatePresence>
                  {showSuggestions && suggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scaleY: 0.92 }}
                      animate={{ opacity: 1, y: 0,  scaleY: 1    }}
                      exit={{    opacity: 0, y: -4,  scaleY: 0.92 }}
                      transition={{ duration: 0.15 }}
                      className="mt-1.5 max-h-[40dvh] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl"
                      style={{
                        background:      "rgba(6,6,10,0.95)",
                        border:          `1px solid ${cfg.color}25`,
                        boxShadow:       "0 8px 32px rgba(0,0,0,0.6)",
                        backdropFilter:  "blur(16px)",
                        transformOrigin: "top",
                      }}
                    >
                      {suggestions.map((book, i) => (
                        <motion.button key={book.id}
                          initial={{ opacity: 0, x: -8 }}
                          animate={{ opacity: 1, x: 0  }}
                          transition={{ delay: i * 0.04 }}
                          onClick={() => goToBook(book.id)}
                          className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-white/5"
                          style={{ borderBottom: i < suggestions.length - 1 ? "1px solid rgba(255,255,255,0.05)" : "none" }}
                        >
                          <div className="shrink-0 w-7 h-10 rounded overflow-hidden"
                            style={{ background: cfg.bg }}>
                            {book.coverUrl && (
                              <img loading="lazy" src={book.coverUrl} alt="" className="w-full h-full object-cover" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-white text-xs font-medium truncate font-sans">
                              {highlightMatch(book.title || "", query)}
                            </p>
                            <p className="text-zinc-400 text-xs truncate font-sans mt-0.5">
                              {book.author}
                            </p>
                          </div>
                          {book.genre && book.genre !== "todos" && (
                            <span className="shrink-0 text-xs px-1.5 py-0.5 rounded-full font-sans uppercase tracking-wide"
                              style={{ background: cfg.bg, color: cfg.color + "99" }}>
                              {book.genre}
                            </span>
                          )}
                        </motion.button>
                      ))}
                      <button onClick={doSearch}
                        className="min-h-11 w-full px-4 py-2.5 text-center text-xs font-sans transition-colors"
                        style={{ color: cfg.color + "88", borderTop: `1px solid ${cfg.color}15` }}
                      >
                        {t("seeAllResults")} →
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          </AnimatePresence>,
          document.body
        )}

      </div>
    </div>

    {/* ── PANELES ── */}
    <Suspense fallback={null}>
      {showConfig && <ConfigPanel open onClose={() => setShowConfig(false)} />}
      {showPulso && <PulsoPanel open onClose={() => setShowPulso(false)} />}
    </Suspense>
    </>
  )
}

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text
  const lower = text.toLowerCase()
  const q     = query.toLowerCase().trim()
  const idx   = lower.indexOf(q)
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <span style={{ color: "#d0d0ff", fontWeight: 600 }}>
        {text.slice(idx, idx + q.length)}
      </span>
      {text.slice(idx + q.length)}
    </>
  )
}
