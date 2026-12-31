import ManuscriptPanel, { type ManuscriptView } from "@/components/ManuscriptPanel"
import { MAX_SECTIONS, reviewManuscript, sectionStats, splitSection } from "@shared/manuscript-tools"
import { useQueryClient } from "@tanstack/react-query"
import RevisionHistory from "@/components/RevisionHistory"
import { accountStorage as localStorage, accountFetch as fetch } from "@/lib/account-context"
import { useState, useRef, useEffect, useCallback, useMemo } from "react"
import { useLocation } from "wouter"
import { motion, AnimatePresence } from "framer-motion"
import { useToast } from "@/hooks/use-toast"
import { BookConflictError, useCreateBook, useUpdateBook } from "@/hooks/use-books"
import { useAuth } from "@/hooks/useAuth"
import { useSettings } from "@/context/SettingsContext"
import { ArrowLeft, Plus, Trash2, BookOpen, FileText, Upload, Save, Globe, EyeOff, ChevronDown, ChevronUp, Layers, ListChecks, Maximize2, Minimize2, Bot } from "lucide-react"
import ParallaxCover from "@/components/ParallaxCover"
import { type CoverFxConfig } from "@/lib/cover-effects"
import { LayerUpload } from "@/components/LayerUpload"
import {
  classifyDurableDraft,
  sameEditableManuscript,
  loadDurableEditorDraft,
  removeDurableEditorDraft,
  saveDurableEditorDraft,
} from "@/lib/editor-drafts"
import { buildDirectionWorkspaceUrl, isServerBookId } from "@/lib/editor-workspace"
import PublicationConsent from "@/components/PublicationConsent"
import type { PublicationAcceptance } from "@shared/legal"

// ── TIPOS ────────────────────────────────────────────────
type Chapter  = { title: string; content: string }
type CoverMode = "simple" | "double" | "triple"

type BookForm = {
  title:        string
  author:       string
  synopsis:     string
  genre:        string
  type:         "book" | "story"
  coverUrl:     string
  coverFx:      CoverFxConfig
  backCoverUrl: string          // contraportada — para tokens de impresión futuros
  premiumCoverUrl: string       // vestido premium — regalo para quienes apoyan
  premiumBackUrl:  string
  chapters:     Chapter[]
  status:       "draft" | "published" | "review"
  spotifyLink:  string
}

type EditableBook = BookForm & {
  id?: number
  revision?: number
  updatedAt?: string
  localSavedAt?: number
}

const genres = [
  { key: "",            label: "Sin género",  tKey: "genreSinGenero",  color: "#d0d0d0", glow: "#888888" },
  { key: "melancolico", label: "Melancólico", tKey: "genreMelancolico",color: "#8aabff", glow: "#3355dd" },
  { key: "terror",      label: "Terror",      tKey: "genreTerror",     color: "#ff7070", glow: "#cc1111" },
  { key: "fantasia",    label: "Fantasía",    tKey: "genreFantasia",   color: "#ffe090", glow: "#cc8800" },
  { key: "misterio",    label: "Misterio",    tKey: "genreMisterio",   color: "#cc99ff", glow: "#8833ee" },
  { key: "romance",     label: "Romance",     tKey: "genreRomance",    color: "#ffaadd", glow: "#dd2288" },
]

const STORAGE_DRAFTS    = "novareads_drafts"
const STORAGE_PUBLISHED = "novareads_authored"

function loadAll(key: string): any[] {
  try { return JSON.parse(localStorage.getItem(key) || "[]") } catch { return [] }
}
function saveAll(key: string, items: any[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(items))
    return true
  } catch (e) {
    // La memoria local es pequeña; los libros grandes (clásicos) no caben.
    // No es un error fatal: el guardado real va al servidor.
    console.warn("No se pudo guardar en memoria local (cuota llena):", e)
    return false
  }
}
function editable<T extends EditableBook>(book: T): T {
  if (book.chapters?.length) return book
  // Legacy single-text titles must not open as an empty chapter.
  const legacy = (book as T & { content?: string }).content
  return { ...book, chapters: [{title:"Capítulo 1",content:typeof legacy === "string" ? legacy : ""}] }
}

type SaveStatus = "idle" | "saving" | "local" | "saved" | "recovered" | "error"

// ── PANEL DE PORTADA ─────────────────────────────────────
function CoverPanel({
  form, gc, coverMode, setCoverMode, onPremiumCoverChange, onPremiumBackChange,
  onCoverChange, onLayerChange, onBackCoverChange,
}: {
  form:            BookForm
  gc:              typeof genres[0]
  coverMode:       CoverMode
  onPremiumCoverChange: (url: string) => void
  onPremiumBackChange:  (url: string) => void
  setCoverMode:    (m: CoverMode) => void
  onCoverChange:   (url: string) => void
  onLayerChange:   (layer: "back" | "mid" | "front", url: string) => void
  onBackCoverChange: (url: string) => void
}) {
  const mainRef      = useRef<HTMLInputElement>(null)
  const backRef      = useRef<HTMLInputElement>(null)
  const midRef       = useRef<HTMLInputElement>(null)
  const frontRef     = useRef<HTMLInputElement>(null)
  const backCoverRef = useRef<HTMLInputElement>(null)
  const premiumCoverRef = useRef<HTMLInputElement>(null)
  const premiumBackRef  = useRef<HTMLInputElement>(null)

  // Construir coverFx según el modo
  const previewFx: CoverFxConfig = useMemo(() => {
    if (coverMode === "simple") return { mode: "simple", layers: {} }
    if (coverMode === "double") return {
      mode: "layered",
      layers: { back: form.coverUrl, mid: form.coverFx?.layers?.mid || "" }
    }
    return {
      mode: "layered",
      layers: {
        back:  form.coverFx?.layers?.back  || form.coverUrl,
        mid:   form.coverFx?.layers?.mid   || "",
        front: form.coverFx?.layers?.front || "",
      }
    }
  }, [coverMode, form.coverUrl, form.coverFx])

  const modes: { key: CoverMode; label: string; desc: string }[] = [
    { key: "simple", label: "Simple",  desc: "1 imagen" },
    { key: "double", label: "Doble",   desc: "2 capas" },
    { key: "triple", label: "3D",      desc: "3 capas" },
  ]

  return (
    <div className="space-y-4">

      {/* Preview 3D en tiempo real */}
      <div className="flex justify-center">
        <ParallaxCover
          title={form.title || "Tu portada"}
          coverUrl={coverMode === "simple" ? form.coverUrl : undefined}
          coverFx={coverMode !== "simple" ? previewFx : undefined}
          accentColor={gc.color}
          accentGlow={gc.glow}
          className="w-36"
        />
      </div>

      {/* Selector de modo */}
      <div>
        <p className="text-xs text-zinc-400 uppercase tracking-widest mb-2 font-sans">
          Modo de portada
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {modes.map(m => (
            <button
              key={m.key}
              onClick={() => setCoverMode(m.key)}
              className="py-2 rounded-xl text-center transition-all"
              style={coverMode === m.key ? {
                background: `${gc.glow}20`,
                border:     `1px solid ${gc.color}50`,
                color:      gc.color,
              } : {
                background: "rgba(255,255,255,0.03)",
                border:     "1px solid rgba(255,255,255,0.07)",
                color:      "rgba(255,255,255,0.65)",
              }}
            >
              <p className="text-xs font-semibold font-sans">{m.label}</p>
              <p className="text-xs opacity-60 font-sans">{m.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Carga de imágenes según el modo */}
      {coverMode === "simple" && (
        <LayerUpload
          label="Portada"
          url={form.coverUrl}
          gc={gc}
          onUpload={url => onCoverChange(url)}
          inputRef={mainRef}
        />
      )}

      {coverMode === "double" && (
        <>
          <LayerUpload
            label="Fondo — capa trasera"
            url={form.coverFx?.layers?.back || form.coverUrl}
            gc={gc}
            onUpload={url => { onCoverChange(url); onLayerChange("back", url) }}
            inputRef={backRef}
            hint="El ambiente, el paisaje"
          />
          <LayerUpload
            label="Sujeto — capa central"
            url={form.coverFx?.layers?.mid || ""}
            gc={gc}
            onUpload={url => onLayerChange("mid", url)}
            inputRef={midRef}
            hint="El personaje o elemento principal"
          />
        </>
      )}

      {coverMode === "triple" && (
        <>
          <LayerUpload
            label="Fondo"
            url={form.coverFx?.layers?.back || ""}
            gc={gc}
            onUpload={url => onLayerChange("back", url)}
            inputRef={backRef}
            hint="Se mueve poco — ambiente"
          />
          <LayerUpload
            label="Sujeto"
            url={form.coverFx?.layers?.mid || ""}
            gc={gc}
            onUpload={url => onLayerChange("mid", url)}
            inputRef={midRef}
            hint="Se mueve — elemento principal"
          />
          <LayerUpload
            label="Primer plano"
            url={form.coverFx?.layers?.front || ""}
            gc={gc}
            onUpload={url => onLayerChange("front", url)}
            inputRef={frontRef}
            hint="Se mueve más — partículas o niebla"
          />
        </>
      )}

      {/* Contraportada — futura impresión física */}
      <div>
        <p className="text-xs text-zinc-400 uppercase tracking-widest mb-1 font-sans flex items-center gap-1">
          Contraportada
          <span className="text-xs px-1.5 py-0.5 rounded-full"
            style={{ background: `${gc.glow}15`, color: gc.color + "88" }}>
            Para impresión física
          </span>
        </p>
        <LayerUpload
          label=""
          url={form.backCoverUrl}
          gc={gc}
          onUpload={url => onBackCoverChange(url)}
          inputRef={backCoverRef}
          hint="Texto de contraportada, autor, editorial"
          compact
        />
      </div>

      {/* ── Vestido PREMIUM (regalo para quienes apoyan la obra) ── */}
      <div className="mt-4 pt-3" style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <p className="text-xs text-zinc-400 uppercase tracking-widest mb-1 font-sans flex items-center gap-1">
          Portada premium ✦
          <span className="text-xs px-1.5 py-0.5 rounded-full"
            style={{ background: "rgba(201,168,87,0.12)", color: "#c9a857cc" }}>
            Se desbloquea al apoyar
          </span>
        </p>
        <p className="text-xs text-zinc-400 font-sans mb-2 leading-snug">
          Un vestido alterno de tu obra —colores distintos, otro acabado— como
          regalo para quienes la apoyan. Opcional; si lo dejas vacío, todos ven la portada normal.
        </p>
        <LayerUpload
          label=""
          url={form.premiumCoverUrl}
          gc={gc}
          onUpload={url => onPremiumCoverChange(url)}
          inputRef={premiumCoverRef}
          hint="Portada premium (frente)"
          compact
        />
        <div className="mt-2">
          <LayerUpload
            label=""
            url={form.premiumBackUrl}
            gc={gc}
            onUpload={url => onPremiumBackChange(url)}
            inputRef={premiumBackRef}
            hint="Contraportada premium (opcional)"
            compact
          />
        </div>
      </div>
    </div>
  )
}



// ── COMPONENTE PRINCIPAL ─────────────────────────────────
export default function Editor() {
  const [, setLocation] = useLocation()
  const { toast }       = useToast()
  const { user }        = useAuth()
  const { t }           = useSettings()
  const createBook      = useCreateBook()
  const updateBook      = useUpdateBook()
  const autoSaveTimer   = useRef<ReturnType<typeof setTimeout> | null>(null)
  const durableSaveQueue = useRef<Promise<void>>(Promise.resolve())
  const localSaveQueue = useRef<Promise<void>>(Promise.resolve())
  const draftIdentity = useRef<number | null>(null)
  const pendingVersion = useRef(0)
  const savedVersion = useRef(0)
  const [saveError, setSaveError] = useState("")
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [leaving, setLeaving] = useState(false)
  const cloudDraftRevision = useRef(0)
  const createdDrafts = useRef(new Map<number, { id: number; revision: number }>())

  const [activeChapter, setActiveChapter] = useState(0)
  const [metaOpen,      setMetaOpen]      = useState(true)
  const [coverTab,      setCoverTab]      = useState<"cover" | "meta">("meta")
  const [coverMode,     setCoverMode]     = useState<CoverMode>("simple")
  const [saveStatus,    setSaveStatus]    = useState<SaveStatus>("idle")
  const [manuscriptDirty, setManuscriptDirty] = useState(false)
  const [focusMode,     setFocusMode]     = useState(false)
  const [tools, setTools] = useState<ManuscriptView | null>(null)
  const [publishing, setPublishing] = useState(false)
  const publicationLock = useRef(false)
  const textArea = useRef<HTMLTextAreaElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const synopsisInput = useRef<HTMLTextAreaElement>(null)
  const statsCache = useRef(new WeakMap<Chapter, ReturnType<typeof sectionStats>>())
  const queryClient = useQueryClient()
  const [showRights, setShowRights] = useState(false)
  const rightsResolver = useRef<((value: PublicationAcceptance | null) => void) | null>(null)
  useEffect(() => () => { rightsResolver.current?.(null) }, [])
  function resolveRights(value: PublicationAcceptance | null) {
    rightsResolver.current?.(value)
    rightsResolver.current = null
    setShowRights(false)
  }
  // Metadata del libro de servidor que se está editando (admin/clásicos).
  // Se preserva al guardar para no corromper autor, idioma, etc.
  const [serverMeta,    setServerMeta]    = useState<any>(null)
  const editingServer = isServerBookId(Number(new URLSearchParams(window.location.search).get("id")))
  const [loadingServer, setLoadingServer] = useState(editingServer)
  const [serverLoadError, setServerLoadError] = useState(false)
  // Ref espejo: el autoguardado lo lee sin quedar "desactualizado"
  const serverMetaRef = useRef<any>(null)
  useEffect(() => { serverMetaRef.current = serverMeta }, [serverMeta])

  const [form, setForm] = useState<EditableBook>({
    title: "", author: "", synopsis: "",
    genre: "", type: !editingServer && new URLSearchParams(window.location.search).get("type") === "story" ? "story" : "book", coverUrl: "",
    coverFx:      { mode: "simple", layers: {} },
    backCoverUrl: "",
    premiumCoverUrl: "", premiumBackUrl: "",
    chapters:     [{ title: "Capítulo 1", content: "" }],
    spotifyLink:  "",
    status:       "draft",
  })
  const formRef = useRef(form)
  const manuscriptDirtyRef = useRef(manuscriptDirty)
  formRef.current = form
  manuscriptDirtyRef.current = manuscriptDirty

  // Las obras nuevas heredan el nombre autenticado; no se presenta un campo
  // editable que sugiera la posibilidad de publicar como otra persona.
  useEffect(() => {
    if (!editingServer && !serverMeta && user?.name) {
      setForm(current => current.author ? current : { ...current, author: user.name })
    }
  }, [user?.name, serverMeta, editingServer])

  // Cargar libro existente si editamos
  useEffect(() => {
    const params     = new URLSearchParams(window.location.search)
    const editId     = params.get("id")
    const editStatus = params.get("status") as "draft" | "published" | null
    const editSource = params.get("source")
    const configureCover = (book: EditableBook) => {
      if (book.coverFx?.mode !== "layered") return
      const layers = book.coverFx.layers || {}
      if (layers.front) setCoverMode("triple")
      else if (layers.mid) setCoverMode("double")
    }
    const recoverCopies = async (id: string, canonical: EditableBook | null) => {
      try {
        const candidates: Array<{
          label: "local" | "cloud"
          savedAt: number
          value: EditableBook
          decision: ReturnType<typeof classifyDurableDraft>
        }> = []
        const durable = await loadDurableEditorDraft<EditableBook>(id)
        if (durable) {
          candidates.push({
            label: "local",
            savedAt: durable.savedAt,
            value: durable.value,
            decision: canonical && sameEditableManuscript(durable.value, canonical) ? "same" : canonical
              ? classifyDurableDraft(durable, {
                  value: canonical,
                  revision: canonical.revision,
                  updatedAt: canonical.updatedAt,
                })
              : "recover",
          })
        }
        if (canonical && isServerBookId(Number(id))) {
          const response = await fetch(`/api/books/${id}/draft`, { credentials: "include" })
          if (response.ok) {
            const payload = await response.json()
            if (payload.draft) {
              cloudDraftRevision.current = payload.draft.draftRevision ?? 0
              const cloudEnvelope = {
                schemaVersion: 2 as const,
                savedAt: Date.parse(payload.draft.updatedAt) || 0,
                baseRevision: payload.draft.baseRevision ?? null,
                baseUpdatedAt: canonical.updatedAt ?? null,
                contentHash: "cloud",
                value: payload.draft.data as EditableBook,
              }
              // A synchronized cloud draft is a normal saved draft, not an
              // unsaved recovery popup, unless its base revision is stale.
              const equal = sameEditableManuscript(cloudEnvelope.value, canonical)
              const sameBase = cloudEnvelope.baseRevision === (canonical.revision ?? 1)
              const stale = cloudEnvelope.baseRevision < (canonical.revision ?? 1)
              if (sameBase) for (const candidate of candidates) {
                if (candidate.label === "local" && sameEditableManuscript(candidate.value, cloudEnvelope.value)) candidate.decision = "same"
              }
              candidates.push({
                label: "cloud",
                savedAt: cloudEnvelope.savedAt,
                value: cloudEnvelope.value,
                decision: equal ? "same" : stale ? "stale" : sameBase ? "recover" : "unknown",
              })
            }
          }
        }
        const useful = candidates
          .filter(candidate => candidate.decision !== "same")
          .sort((a, b) => b.savedAt - a.savedAt)
        const candidate = useful[0]
        if (!candidate) return
        const when = candidate.savedAt
          ? new Date(candidate.savedAt).toLocaleString()
          : "fecha desconocida"
        const stale = candidate.decision === "stale"
        const normalCloudDraft = candidate.label === "cloud" && canonical?.status === "draft" && candidate.decision === "recover"
        const accept = normalCloudDraft || window.confirm(stale
          ? `Hay una copia ${candidate.label === "cloud" ? "en la nube" : "local"} anterior a la revisión actual (${when}). No se aplicará automáticamente. ¿Quieres recuperarla como borrador para compararla?`
          : `Hay una copia de recuperación ${candidate.label === "cloud" ? "en la nube" : "local"} con cambios (${when}). ¿Quieres continuar desde esa copia?`)
        if (!accept) return
        setForm(editable({
          ...(canonical ?? candidate.value),
          ...candidate.value,
          id: canonical?.id ?? candidate.value.id,
          revision: canonical?.revision ?? candidate.value.revision,
          updatedAt: canonical?.updatedAt ?? candidate.value.updatedAt,
          status: canonical?.status ?? candidate.value.status ?? "draft",
        }))
        setManuscriptDirty(true)
        setMetaOpen(false)
        if (normalCloudDraft) { setSaveStatus("saved"); setSavedAt(candidate.savedAt || Date.now()) }
        else { setSaveStatus("recovered"); setTimeout(() => setSaveStatus("idle"), 3500) }
      } catch (error) {
        console.warn("No se pudieron comparar las copias de recuperación", error)
      }
    }

    if (!editId) return
    const source = editStatus === "draft" ? STORAGE_DRAFTS : STORAGE_PUBLISHED
    const found = loadAll(source).find((b: any) => String(b.id) === editId) as EditableBook | undefined
    if (found) {
      setForm(editable(found))
      savedVersion.current = pendingVersion.current
      setManuscriptDirty(false)
      setMetaOpen(false)
      configureCover(found)
    }

    if (!isServerBookId(Number(editId))) {
      void recoverCopies(editId, found ?? null)
      return
    }

    // Para toda obra persistida, el servidor es canónico. La copia local solo
    // se propone después de comparar revisión y fecha.
    void (async () => {
      try {
        const res = await fetch(`/api/books/${editId}`, { credentials: "include" })
        if (!res.ok) {
          // A server manuscript is authoritative. Never open an empty editor
          // or permit a blind write while its revision/author cannot load.
          setServerLoadError(true)
          return
        }
        const book = editable(await res.json() as EditableBook & Record<string, any>)
        setForm(book)
        savedVersion.current = pendingVersion.current
        setManuscriptDirty(false)
        setMetaOpen(false)
        configureCover(book)
        if (editSource === "server" || book.isClassic) {
          setServerMeta({
            id: book.id,
            author: book.author ?? "",
            authorId: book.authorId ?? null,
            isClassic: !!book.isClassic,
            isAuthored: !!book.isAuthored,
            status: book.status || "published",
            originalLanguage: book.originalLanguage || "",
            gutenbergId: book.gutenbergId ?? null,
            publicationYear: book.publicationYear ?? null,
          })
        }
        await recoverCopies(editId, book)
      } catch {
        setServerLoadError(true)
      } finally {
        setLoadingServer(false)
      }
    })()
  }, [])

  function update<K extends keyof BookForm>(key: K, value: BookForm[K]) {
    setForm(f => ({ ...f, [key]: value }))
    setManuscriptDirty(true)
    triggerAutoSave()
  }

  function updateChapter(i: number, key: keyof Chapter, value: string) {
    setForm(f => {
      const chapters = [...f.chapters]
      chapters[i] = { ...chapters[i], [key]: value }
      return { ...f, chapters }
    })
    setManuscriptDirty(true)
    triggerAutoSave()
  }

  async function saveCloudDraft(currentForm: EditableBook): Promise<void> {
    if (!isServerBookId(currentForm.id) && currentForm.id && currentForm.title.trim()) {
      const localId = currentForm.id
      let canonical = createdDrafts.current.get(localId)
      if (!canonical) {
        const response = await fetch("/api/books/drafts", {
          method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
          body: JSON.stringify({ draftId: String(localId), data: currentForm }),
        })
        if (!response.ok) throw new Error("La copia local está guardada; no se pudo respaldar en la nube")
        canonical = await response.json()
        if (!canonical || !Number.isInteger(canonical.id)) throw new Error("Respuesta de borrador inválida")
        createdDrafts.current.set(localId, canonical)
      }
      // A slow creation response must retain the edits typed while it was in flight.
      const latest = formRef.current
      const source = latest.id === localId || latest.id === canonical.id ? latest : currentForm
      const mapped = { ...source, id: canonical.id, revision: canonical.revision }
      await saveDurableEditorDraft(canonical.id, mapped)
      setForm(current => current.id === localId ? { ...current, id: canonical!.id, revision: canonical!.revision } : current)
      saveAll(STORAGE_DRAFTS, [...loadAll(STORAGE_DRAFTS).filter((draft: any) => draft.id !== localId && draft.id !== canonical!.id), mapped])
      currentForm = mapped
    }
    if (!isServerBookId(currentForm.id) || !Number.isInteger(currentForm.revision)) return
    const response = await fetch(`/api/books/${currentForm.id}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        baseRevision: currentForm.revision,
        expectedDraftRevision: cloudDraftRevision.current,
        data: currentForm,
      }),
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 409) {
      throw new BookConflictError(
        payload.message || "Existe una copia más reciente del manuscrito.",
        Number(payload.currentRevision ?? currentForm.revision),
      )
    }
    if (!response.ok) throw new Error(payload.message || "No se pudo sincronizar el borrador")
    cloudDraftRevision.current = payload.draft?.draftRevision ?? cloudDraftRevision.current
  }

  // Local writes are serialized independently of the network, including route cleanup.
  function recoveryCopy(snapshot: EditableBook) {
    const id = snapshot.id || draftIdentity.current || Date.now()
    draftIdentity.current = id
    const record = { ...snapshot, id, localSavedAt: Date.now() }
    const fallback = !isServerBookId(id) && saveAll(STORAGE_DRAFTS,
      [...loadAll(STORAGE_DRAFTS).filter((item: any) => item.id !== id), { ...record, status: "draft" }])
    const local = localSaveQueue.current.catch(() => undefined)
      .then(() => saveDurableEditorDraft(id, record))
      .catch(error => { if (!fallback) throw error })
    localSaveQueue.current = local
    return { record, local }
  }
  const recoveryRef = useRef(recoveryCopy)
  recoveryRef.current = recoveryCopy

  function doSaveDraft(snapshot: EditableBook, isAuto = false): Promise<void> {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    const version = pendingVersion.current
    const { record, local } = recoveryCopy(snapshot)
    if (!snapshot.id) setForm(current => ({ ...current, id: record.id }))
    setSaveStatus("saving")
    const synced = durableSaveQueue.current.catch(() => undefined).then(async () => {
      await local
      await saveCloudDraft(record)
    })
    durableSaveQueue.current = synced
    void local.then(() => {
      savedVersion.current = Math.max(savedVersion.current, version)
      if (version === pendingVersion.current) { setSaveStatus("local"); setSavedAt(Date.now()) }
    }).catch(error => {
      setSaveStatus("error")
      setSaveError(error instanceof Error ? error.message : "No se pudo guardar. Mantén el editor abierto y reintenta.")
    })
    void synced.then(() => {
      if (version !== pendingVersion.current) return
      setSaveStatus(!isServerBookId(record.id) && !record.title.trim() ? "local" : "saved"); setSaveError(""); setSavedAt(Date.now())
      if (isServerBookId(record.id) || createdDrafts.current.has(record.id)) void queryClient.invalidateQueries({queryKey:["/api/books/mine"]})
      if (!isAuto) toast({ title: !isServerBookId(record.id) && !record.title.trim() ? "Borrador guardado en este dispositivo" : "Borrador sincronizado" })
    }).catch(error => {
      if (version !== pendingVersion.current) return
      setSaveStatus(savedVersion.current >= version ? "local" : "error")
      setSaveError(error instanceof Error ? error.message : "La nube no confirmó el guardado. Reintenta la sincronización.")
    })
    return local
  }

  const triggerAutoSave = useCallback(() => {
    pendingVersion.current += 1
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    setSaveStatus("idle")
    autoSaveTimer.current = setTimeout(() => { void doSaveDraft(formRef.current, true) }, 2000)
  }, [])

  function backupDraft() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(formRef.current, null, 2)], { type: "application/json" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `tloque-${formRef.current.id}-borrador.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  async function restoreRevision(target: number) {
    const current = formRef.current
    if (!isServerBookId(current.id) || !current.revision) throw new Error("Espera a que se guarde la obra.")
    if (pendingVersion.current > savedVersion.current) await doSaveDraft(current, true)
    await durableSaveQueue.current
    const response = await fetch(`/api/books/${current.id}/revisions/${target}/restore`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: current.revision, expectedDraftRevision: cloudDraftRevision.current, asDraft: true }),
    })
    const data = await response.json()
    if (!response.ok || !data.restoredToDraft || !data.draft?.data) throw new Error(data.message || "Revisa la conexión y recarga la obra.")
    const next: EditableBook = { ...current, ...data.draft.data, status: current.status, id: current.id, revision: current.revision }
    if (!next.chapters?.length) next.chapters = [{ title: "Capítulo 1", content: data.draft.data.content || "" }]
    cloudDraftRevision.current = data.draft.draftRevision
    setForm(next)
    formRef.current = next
    setActiveChapter(0)
    setCoverMode(next.coverFx?.mode !== "layered" ? "simple" : next.coverFx.layers?.front ? "triple" : "double")
    setManuscriptDirty(true)
    setSavedAt(Date.now())
    setSaveError("")
    setSaveStatus("saved")
    try { await recoveryCopy(next).local }
    catch { setSaveError("Borrador recuperado en la nube. No se pudo actualizar la copia en este dispositivo.") }
    toast({ title: `Revisión ${target} recuperada como borrador privado` })
  }

  function saveDraft() {
    if (publicationLock.current || rightsResolver.current) return
    void doSaveDraft(formRef.current).catch(() => undefined)
  }

  async function leaveEditor(path: string) {
    if (leaving || publicationLock.current) return
    setLeaving(true)
    try {
      if (pendingVersion.current > savedVersion.current) await doSaveDraft(formRef.current, true)
      setLocation(path)
    } catch { setLeaving(false) }
  }

  useEffect(() => {
    const persist = () => {
      if (pendingVersion.current > savedVersion.current) void recoveryRef.current(formRef.current).local.catch(() => undefined)
    }
    const hidden = () => { if (document.visibilityState === "hidden") persist() }
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("pagehide", persist)
    const warn = (event: BeforeUnloadEvent) => {
      if (pendingVersion.current > savedVersion.current) { persist(); event.preventDefault(); event.returnValue = "" }
    }
    window.addEventListener("beforeunload", warn)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
      window.removeEventListener("pagehide", persist)
      window.removeEventListener("beforeunload", warn)
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
      // SPA Back/Forward and other route exits do not fire pagehide.
      persist()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault()
        saveDraft()
      }
      if (event.key === "Escape" && focusMode) setFocusMode(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [form, focusMode])

  async function publish() {
    if (rightsResolver.current || publicationLock.current || report.errors.length) return
    if (!form.title.trim() || !form.synopsis.trim()) {
      toast({ title: "Faltan datos", description: "Título y sinopsis son obligatorios." })
      return
    }
    if (form.chapters.every(c => !c.content.trim())) {
      toast({ title: "Sin contenido", description: "Escribe al menos un capítulo." })
      return
    }

    const legalAcceptance = await new Promise<PublicationAcceptance | null>(resolve => {
      rightsResolver.current = resolve
      setShowRights(true)
    })
    if (!legalAcceptance || publicationLock.current) return
    publicationLock.current = true
    setPublishing(true)
    setSaveStatus("saving")

    // Construir coverFx final según el modo
    let finalCoverFx: CoverFxConfig = { mode: "simple", layers: {} }
    if (coverMode === "double" || coverMode === "triple") {
      finalCoverFx = {
        mode:   "layered",
        layers: {
          back:  form.coverFx?.layers?.back  || form.coverUrl || "",
          mid:   form.coverFx?.layers?.mid   || "",
          front: coverMode === "triple" ? (form.coverFx?.layers?.front || "") : "",
        }
      }
    }

    try {
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
      // Autosave can create the canonical draft while the permissions dialog is open.
      // Resolve its ID only once the queue has settled. A conflict blocks publication.
      await durableSaveQueue.current
      const latestId = formRef.current.id ?? draftIdentity.current ?? form.id
      const created = latestId ? createdDrafts.current.get(latestId) : undefined
      const localId = created?.id ?? latestId
      const serverPayload = {
        legalAcceptance,
        title:        form.title,
        // Si es edición de servidor (admin/clásico), preservar autor original
        author:       serverMeta ? form.author : (user?.name || form.author),
        authorId:     serverMeta ? serverMeta.authorId : (user?.id ?? null),
        synopsis:     form.synopsis,
        genre:        form.genre,
        type:         form.type,
        status:       (serverMeta?.status === "review" ? "review" : "published") as any,
        chapters:     form.chapters,
        coverUrl:     form.coverUrl || "",
        coverFx:      finalCoverFx,
        backCoverUrl: form.backCoverUrl || "",
        premiumCoverUrl: form.premiumCoverUrl || "",
        premiumBackUrl:  form.premiumBackUrl  || "",
        content:      form.chapters[0]?.content || "",
        spotifyLink:  form.spotifyLink || "",
        isSaved:      false,
        isAuthored:   serverMeta ? serverMeta.isAuthored : true,
        // Preservar identidad de clásico para no corromperlo
        ...(serverMeta ? {
          isClassic:        serverMeta.isClassic,
          originalLanguage: serverMeta.originalLanguage,
          gutenbergId:      serverMeta.gutenbergId,
        } : {}),
      }

      let serverId: number | undefined
      let serverBook: any

      if (isServerBookId(localId)) {
        serverBook = await updateBook.mutateAsync({
          id: localId,
          ...serverPayload,
          expectedRevision: Number(created?.revision ?? formRef.current.revision ?? form.revision),
          expectedDraftRevision: cloudDraftRevision.current,
        })
        serverId = localId
      } else {
        serverBook = await createBook.mutateAsync(serverPayload)
        serverId = serverBook.id
      }

      void queryClient.invalidateQueries({queryKey:["gutenberg-catalog"]})
      void queryClient.invalidateQueries({predicate: q => String(q.queryKey[0]).startsWith("/api/authors/")})
      if (serverId && serverBook?.id === serverId && serverBook.status === "published") {
        queryClient.setQueryData(["/api/books/:id",serverId], serverBook)
      }
      // Edición de servidor (admin/clásico): NO se guarda en la lista local
      // del admin; vive en el servidor. Solo confirmar y volver.
      if (serverMeta) {
        savedVersion.current = pendingVersion.current
        setManuscriptDirty(false)
        if (form.id) void removeDurableEditorDraft(form.id).catch(() => undefined)
        setSaveStatus("saved")
        toast({
          title: "Cambios guardados ✦",
          description: serverMeta.status === "review"
            ? "El libro sigue en revisión con tus correcciones."
            : "La edición se guardó en el catálogo.",
        })
        // Imported classics belong to their original author, not the admin's
        // personal Published tab. Open the actual book rather than an empty list.
        setLocation(serverMeta.status !== "review" && serverBook?.status === "published" && serverId ? `/book/${serverId}` : "/library")
        return
      }

      const finalId = serverId || localId || Date.now()
      const finalStatus = serverBook?.status === "review" ? "review" : "published"
      const book = {
        ...form,
        ...serverBook,
        id: finalId,
        status: finalStatus,
        coverFx: finalCoverFx,
        localSavedAt: Date.now(),
      }
      saveAll(STORAGE_DRAFTS, loadAll(STORAGE_DRAFTS).filter((b: any) => b.id !== localId))
      saveAll(STORAGE_PUBLISHED, loadAll(STORAGE_PUBLISHED).filter((b: any) => b.id !== localId && b.id !== finalId))
      const destination = finalStatus === "published" ? STORAGE_PUBLISHED : STORAGE_DRAFTS
      const current = loadAll(destination)
      saveAll(destination, current.some((b: any) => b.id === localId || b.id === finalId)
        ? current.map((b: any) => (b.id === localId || b.id === finalId) ? book : b)
        : [...current, book])
      setForm(book)
      savedVersion.current = pendingVersion.current
      setManuscriptDirty(false)
      if (localId) void removeDurableEditorDraft(localId).catch(() => undefined)
      setSaveStatus("saved")
      toast(finalStatus === "review"
        ? { title: "Correcciones guardadas", description: "La obra permanece en revisión hasta que administración la restaure." }
        : { title: "¡Historia publicada! ✦", description: "Ya visible para todos los lectores." })
      setLocation(finalStatus === "published" && serverId ? `/book/${serverId}` : "/library?tab=drafts")
    } catch (err) {
      setSaveStatus("error")
      if (err instanceof BookConflictError) {
        void saveDurableEditorDraft(form.id ?? Date.now(), form).catch(() => undefined)
        toast({
          title: "La obra cambió en otra sesión",
          description: `El servidor está en la revisión ${err.currentRevision}. Tu versión se conservó como borrador y no se publicó encima.`,
        })
        return
      }
      // Para libros de servidor (clásicos/admin), no intentamos guardar en
      // memoria local (son enormes). Solo avisamos del fallo de conexión.
      if (serverMeta) {
        toast({ title: "No se pudo guardar", description: err instanceof Error ? err.message : "Revisa tu conexión e inténtalo de nuevo." })
        return
      }
      const id = formRef.current.id || draftIdentity.current || form.id || Date.now()
      const book = { ...form, id, status: "draft" as const, localSavedAt: Date.now() }
      void saveDurableEditorDraft(id, book).catch(() => undefined)
      if (!isServerBookId(id)) {
        const drafts = loadAll(STORAGE_DRAFTS)
        saveAll(STORAGE_DRAFTS,
          drafts.some((entry: any) => entry.id === id)
            ? drafts.map((entry: any) => entry.id === id ? book : entry)
            : [...drafts, book],
        )
      }
      toast({
        title: "No se publicó",
        description: err instanceof Error ? err.message : "La copia quedó como borrador local. Revisa la conexión e inténtalo nuevamente.",
      })
    } finally {
      publicationLock.current = false
      setPublishing(false)
    }
  }

  async function unpublish() {
    const id = form.id
    if (!id) return
    setSaveStatus("saving")
    try {
      let canonical: EditableBook = { ...form, status: "draft" }
      if (isServerBookId(id)) {
        canonical = await updateBook.mutateAsync({
          id,
          status: "draft",
          expectedRevision: Number(form.revision),
          expectedDraftRevision: cloudDraftRevision.current,
        }) as EditableBook
      }
      const book = { ...canonical, id, status: "draft" as const, localSavedAt: Date.now() }
      if (!serverMeta) {
        saveAll(STORAGE_PUBLISHED, loadAll(STORAGE_PUBLISHED).filter((entry: any) => entry.id !== id))
        const drafts = loadAll(STORAGE_DRAFTS)
        saveAll(STORAGE_DRAFTS,
          drafts.some((entry: any) => entry.id === id)
            ? drafts.map((entry: any) => entry.id === id ? book : entry)
            : [...drafts, book],
        )
        await saveDurableEditorDraft(id, book)
      }
      setForm(book)
      savedVersion.current = pendingVersion.current
      setManuscriptDirty(false)
      setSaveStatus("saved")
      toast({ title: "Historia despublicada", description: "Ya no aparece en el catálogo público." })
      setLocation("/library")
    } catch (error) {
      setSaveStatus("error")
      toast({
        title: "No se pudo despublicar",
        description: error instanceof BookConflictError
          ? "La obra cambió en otra sesión. Recarga antes de intentarlo de nuevo."
          : "El servidor no confirmó el cambio; la obra sigue publicada.",
      })
    }
  }

  function editSection(index?: number) {
    setTools(null)
    if (index === undefined) {
      setMetaOpen(true); setCoverTab("meta"); setFocusMode(false)
      window.requestAnimationFrame(() => {
        const target = !form.title.trim() || form.title.trim().length > 200 ? titleInput.current : synopsisInput.current
        target?.focus(); target?.scrollIntoView({block:"center"})
      })
      return
    }
    setActiveChapter(index)
    if (window.matchMedia("(max-width: 767px)").matches) setMetaOpen(false)
    window.requestAnimationFrame(() => document.getElementById("writing-panel")?.scrollIntoView({block:"start"}))
  }

  function applyStructure(chapters: Chapter[], index: number) {
    if (chapters === form.chapters || !chapters.length || chapters.length > MAX_SECTIONS) return
    update("chapters", chapters)
    editSection(index)
  }

  function divide() {
    const parts = splitSection(form.chapters, activeChapter, textArea.current?.selectionStart ?? 0)
    if (parts === form.chapters) {
      toast({title:"Coloca el cursor entre dos partes del texto para dividir el capítulo."})
      return
    }
    applyStructure(parts, activeChapter+1)
  }

  function addChapter() {
    if (form.chapters.length >= MAX_SECTIONS) return
    const n = form.chapters.length + 1
    setForm(f => ({ ...f, chapters: [...f.chapters, { title: `Capítulo ${n}`, content: "" }] }))
    setActiveChapter(form.chapters.length)
    setManuscriptDirty(true)
    triggerAutoSave()
  }

  function removeChapter(index: number) {
    if (form.chapters.length <= 1) return
    const chapter = form.chapters[index]
    if (chapter?.content.trim() && !window.confirm(`¿Eliminar “${chapter.title || `Capítulo ${index + 1}`}”? Esta acción no se puede deshacer.`)) return
    const updated = form.chapters.filter((_, i) => i !== index)
    setForm(f => ({ ...f, chapters: updated }))
    setActiveChapter(Math.min(index < activeChapter ? activeChapter - 1 : activeChapter, updated.length - 1))
    setManuscriptDirty(true)
    triggerAutoSave()
  }

  const gc           = genres.find(g => g.key === form.genre) || genres[0]
  const stats = useMemo(() => form.chapters.map(chapter => {
    let result = statsCache.current.get(chapter)
    if (!result) {
      result = sectionStats(chapter.content)
      statsCache.current.set(chapter, result)
    }
    return result
  }), [form.chapters])
  const report = useMemo(() => reviewManuscript(form, stats), [form, stats])
  const totalWords = report.words
  const chapterWords = stats[activeChapter]?.words || 0
  const allowChapters = form.type !== "story" || form.chapters.length > 1
  const directionUrl = buildDirectionWorkspaceUrl(form.id, activeChapter)

  function openDirectionWorkspace() {
    if (!directionUrl) {
      toast({
        title: "Guarda la obra en Tloque primero",
        description: "Dirección trabaja sobre una versión persistida del manuscrito.",
      })
      return
    }
    if (manuscriptDirty) {
      toast({
        title: "Hay cambios sin sincronizar",
        description: "Publica o actualiza la obra antes de abrir Dirección para evitar una partitura desfasada.",
      })
      return
    }
    void leaveEditor(directionUrl)
  }

  if (loadingServer || serverLoadError) return <main className="grid min-h-[70vh] place-items-center bg-black p-6 text-zinc-100">
    <section className="max-w-md space-y-3 rounded-2xl border border-white/10 p-6" role={serverLoadError ? "alert" : "status"}>
      <h1 className="text-xl font-medium">{serverLoadError ? "No se pudo abrir la edición" : "Abriendo el manuscrito…"}</h1>
      <p className="text-sm text-zinc-400">{serverLoadError ? "Tus cambios guardados siguen intactos. Vuelve a cargar la edición para recuperar la versión correcta." : "Recuperando el título, autor, capítulos y revisión guardados."}</p>
      {serverLoadError && <div className="flex flex-wrap gap-3"><button className="rounded-lg bg-white/10 px-4 py-3" onClick={() => window.location.reload()}>Reintentar</button><button className="rounded-lg border border-white/20 px-4 py-3" onClick={() => setLocation("/library")}>Volver a la biblioteca</button></div>}
    </section>
  </main>

  return (
    <div className="min-h-screen bg-black text-zinc-300 overflow-x-hidden">
      {tools && <ManuscriptPanel initial={tools} book={form} index={activeChapter} report={report} stats={stats}
        classic={serverMeta?.gutenbergId} edit={editSection} apply={applyStructure} onClose={()=>setTools(null)}
        publish={()=>{ setTools(null); void publish() }} />}
      {publishing && <div className="fixed inset-0 z-[905] grid place-items-center bg-black/80 text-white" role="status">Guardando la edición…</div>}
      {showRights && <PublicationConsent category={form.type} classic={!!serverMeta?.isClassic} onConfirm={resolveRights} onCancel={() => resolveRights(null)} />}

      {saveError && <div role="alert" className="fixed bottom-4 left-4 right-4 z-[100] mx-auto max-w-xl rounded-xl border border-amber-200/40 bg-zinc-950 p-4 text-sm text-amber-100">
        <p>{saveError}</p><button className="mt-2 min-h-11 rounded-lg border border-white/30 px-4 text-white" onClick={saveDraft}>Reintentar guardado</button>
      </div>}

      <fieldset className="m-0 min-w-0 border-0 p-0" disabled={publishing || showRights}>
      {/* ── BARRA SUPERIOR ── */}
      <div
        className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-3 sm:px-4 py-2.5"
        style={{
          background:     "rgba(0,0,0,0.92)",
          backdropFilter: "blur(20px)",
          borderBottom:   "1px solid rgba(255,255,255,0.06)",
        }}
      >
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <motion.button
            whileTap={{ scale: 0.92 }}
            onClick={() => { void leaveEditor("/library") }} disabled={leaving}
            className="grid min-h-11 min-w-11 place-items-center rounded-lg"
            style={{ color: "rgba(255,255,255,0.65)" }}
            aria-label="Volver a la biblioteca"
          >
            <ArrowLeft className="w-4 h-4" />
          </motion.button>

          <div className="min-w-0 break-words text-[11px] leading-tight text-zinc-300 sm:text-xs" role="status" aria-live="polite" data-testid="editor-save-state">
            <span>{saveStatus === "saving" ? "Guardando…" : saveStatus === "saved" ? "Sincronizado" : saveStatus === "local" ? "Guardado en este dispositivo" : saveStatus === "error" ? "Sin guardar" : saveStatus === "recovered" ? "Borrador recuperado" : pendingVersion.current > savedVersion.current ? "Cambios sin guardar" : "Borrador"}</span>
            {savedAt && <time className="hidden sm:inline"> · {new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>}
          </div>
        </div>

        <div className="flex min-w-0 max-w-[72%] shrink-0 items-center gap-0.5 overflow-x-auto sm:gap-2">
          {isServerBookId(form.id) && form.id && form.revision && !loadingServer && <RevisionHistory key={form.id} id={form.id} revision={form.revision} restore={restoreRevision} backup={backupDraft} />}
          <button
            onClick={() => setTools("check")} aria-label="Revisar manuscrito" data-testid="editor-check"
            className="grid min-h-11 min-w-9 place-items-center rounded-lg border border-white/10 text-amber-100 sm:min-w-11">
            <ListChecks size={17} />
          </button>
          <button
            onClick={() => setFocusMode(value => !value)}
            className="hidden sm:flex p-2 rounded-lg text-white/65 border border-white/[.07] bg-white/[.03]"
            aria-label={focusMode ? "Salir del modo enfoque" : "Modo enfoque"}
          >
            {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={openDirectionWorkspace}
            className="flex min-h-11 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-sans transition"
            style={directionUrl && !manuscriptDirty ? {
              borderColor: "rgba(196,181,253,.22)",
              background: "rgba(196,181,253,.08)",
              color: "rgba(221,214,254,.78)",
            } : {
              borderColor: "rgba(255,255,255,.06)",
              background: "rgba(255,255,255,.025)",
              color: "rgba(255,255,255,0.65)",
            }}
            title={manuscriptDirty ? "Sincroniza el manuscrito antes de abrir Dirección" : "Abrir Dirección avanzada"}
            aria-label="Abrir Dirección avanzada"
          >
            <Bot className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Dirección</span>
          </button>
          <motion.button
            whileTap={{ scale: 0.93 }}
            onClick={saveDraft}
            className="flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-xs font-sans"
            style={{
              background: "rgba(255,255,255,0.05)",
              border:     "1px solid rgba(255,255,255,0.1)",
              color:      "rgba(255,255,255,0.65)",
            }}
            aria-label="Guardar borrador"
          >
            <Save className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Borrador</span>
          </motion.button>

          {form.status === "published" && (
            <motion.button
              whileTap={{ scale: 0.93 }}
              onClick={unpublish}
              className="flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-xs font-sans"
              style={{ background: "rgba(255,100,100,0.1)", color: "rgba(255,100,100,0.7)" }}
              aria-label="Despublicar obra"
            >
              <EyeOff className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Despublicar</span>
            </motion.button>
          )}

          <motion.button
            whileTap={{ scale: 0.93 }}
            onClick={() => setTools("check")} disabled={publishing}
            className="flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-xs font-sans font-semibold"
            style={{
              background: `linear-gradient(135deg, ${gc.glow}cc, ${gc.color})`,
              color:      "rgba(0,0,0,0.85)",
              boxShadow:  `0 2px 12px ${gc.glow}50`,
            }}
            aria-label="Publicar obra"
          >
            <Globe className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Publicar</span>
          </motion.button>
        </div>
      </div>

      {/* ── LAYOUT PRINCIPAL ── */}
      <div className={`pt-16 flex flex-col md:flex-row md:gap-0 mx-auto transition-[max-width] duration-300 ${focusMode ? "max-w-4xl" : "max-w-6xl"}`}>

        {/* ── PANEL IZQUIERDO — METADATA + PORTADA ── */}
        {!focusMode && <div
          className="w-full md:w-[300px] lg:w-[320px] shrink-0 md:border-r"
          style={{ borderColor: "rgba(255,255,255,0.06)" }}
        >
          {/* Toggle móvil */}
          <button
            onClick={() => setMetaOpen(o => !o)}
            className="md:hidden w-full flex items-center gap-3 px-4 py-3 border-b"
            style={{ borderColor: "rgba(255,255,255,0.07)" }}
          >
            <div className="w-8 h-11 rounded-md overflow-hidden shrink-0"
              style={{ background: `${gc.glow}18`, border: `1px solid ${gc.color}25` }}>
              {form.coverUrl
                ? <img loading="lazy" src={form.coverUrl} className="w-full h-full object-cover" />
                : <div className="w-full h-full flex items-center justify-center">
                    <Upload className="w-3 h-3" style={{ color: gc.color + "60" }} />
                  </div>
              }
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="text-white text-xs font-medium truncate">{form.title || "Sin título"}</p>
              <p className="text-zinc-400 text-xs font-sans mt-0.5">
                {form.author || "Sin autor"} · {totalWords} palabras
              </p>
            </div>
            {metaOpen ? <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
                      : <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />}
          </button>

          <AnimatePresence>
            {metaOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: "easeInOut" }}
                className="overflow-hidden"
              >
                <div className="md:sticky md:top-16 overflow-y-auto md:max-h-[calc(100vh-64px)]">

                  {/* Tabs: Meta / Portada */}
                  <div className="flex border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                    {[
                      { key: "meta",  label: "Detalles",  icon: FileText },
                      { key: "cover", label: "Portada 3D", icon: Layers   },
                    ].map(({ key, label, icon: Icon }) => (
                      <button
                        key={key}
                        onClick={() => setCoverTab(key as any)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-sans transition-all"
                        style={coverTab === key ? {
                          color:        gc.color,
                          borderBottom: `2px solid ${gc.color}`,
                        } : {
                          color:        "rgba(255,255,255,0.65)",
                          borderBottom: "2px solid transparent",
                        }}
                      >
                        <Icon className="w-3 h-3" /> {label}
                      </button>
                    ))}
                  </div>

                  <div className="p-4 space-y-4">

                    {/* ── TAB META ── */}
                    {coverTab === "meta" && (
                      <>
                        {/* Portada simple preview */}
                        <div
                          onClick={() => setCoverTab("cover")}
                          className="relative mx-auto cursor-pointer"
                          style={{ width: "100%", maxWidth: 140 }}
                        >
                          <ParallaxCover
                            title={form.title || "Tu portada"}
                            coverUrl={form.coverUrl}
                            coverFx={form.coverFx}
                            accentColor={gc.color}
                            accentGlow={gc.glow}
                            className="w-full aspect-[2/3]"
                          />
                          <div className="absolute inset-0 flex items-end justify-center pb-2 opacity-0 hover:opacity-100 transition-opacity">
                            <span className="text-xs font-sans px-2 py-0.5 rounded-full"
                              style={{ background: "rgba(0,0,0,0.8)", color: gc.color }}>
                              Editar portada
                            </span>
                          </div>
                        </div>

                        {/* Campos de texto */}
                        {[
                          { label: "Título",   field: "title"       as const, placeholder: "El nombre de tu historia" },
                          { label: "Autor",    field: "author"      as const, placeholder: "Tu nombre"                },
                          { label: "Spotify",  field: "spotifyLink" as const, placeholder: "https://open.spotify.com/playlist/..." },
                        ].map(({ label, field, placeholder }) => (
                          <div key={field}>
                            <label className="text-xs text-zinc-400 uppercase tracking-widest mb-1 block font-sans">
                              {label}
                            </label>
                            <input
                              ref={field === "title" ? titleInput : undefined}
                              value={(form as any)[field]}
                              onChange={e => update(field, e.target.value)}
                              readOnly={field === "author" && (!serverMeta || serverMeta.isClassic)}
                              placeholder={placeholder}
                              className="w-full text-white text-sm outline-none font-sans rounded-lg px-3 py-2"
                              style={{
                                background: "rgba(255,255,255,0.04)",
                                border:     "1px solid rgba(255,255,255,0.08)",
                                caretColor: gc.color,
                              }}
                              onFocus={e => e.target.style.borderColor = gc.color + "50"}
                              onBlur={e  => e.target.style.borderColor = "rgba(255,255,255,0.08)"}
                            />
                          </div>
                        ))}

                        {/* Tipo */}
                        <div>
                          <label className="text-xs text-zinc-400 uppercase tracking-widest mb-1.5 block font-sans">
                            Tipo
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            {(["book", "story"] as const).map(tp => (
                              <button
                                key={tp}
                                onClick={() => update("type", tp)}
                                className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-sans transition-all"
                                style={form.type === tp ? {
                                  background: `${gc.glow}20`,
                                  border:     `1px solid ${gc.color}50`,
                                  color:      gc.color,
                                } : {
                                  background: "rgba(255,255,255,0.03)",
                                  border:     "1px solid rgba(255,255,255,0.07)",
                                  color:      "rgba(255,255,255,0.65)",
                                }}
                              >
                                {tp === "book"
                                  ? <><BookOpen className="w-3 h-3" /> Libro</>
                                  : <><FileText className="w-3 h-3" /> Relato</>
                                }
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Género */}
                        <div>
                          <label className="text-xs text-zinc-400 uppercase tracking-widest mb-1.5 block font-sans">
                            Género
                          </label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {genres.map(g => (
                              <button
                                key={g.key}
                                onClick={() => update("genre", g.key)}
                                className="py-1.5 rounded-lg text-xs font-sans transition-all"
                                style={form.genre === g.key ? {
                                  background: `${g.glow}20`,
                                  border:     `1px solid ${g.color}55`,
                                  color:      g.color,
                                  boxShadow:  `0 0 10px ${g.glow}30`,
                                } : {
                                  background: "rgba(255,255,255,0.03)",
                                  border:     "1px solid rgba(255,255,255,0.07)",
                                  color:      "rgba(255,255,255,0.65)",
                                }}
                              >
                                {t(g.tKey)}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Sinopsis */}
                        <div>
                          <label className="text-xs text-zinc-400 uppercase tracking-widest mb-1 block font-sans">
                            Sinopsis
                          </label>
                          <textarea
                            ref={synopsisInput}
                            value={form.synopsis}
                            onChange={e => update("synopsis", e.target.value)}
                            placeholder={t("synopsisPlaceholder")}
                            rows={3}
                            className="w-full text-white text-xs font-sans outline-none rounded-lg px-3 py-2 resize-none leading-relaxed"
                            style={{
                              background: "rgba(255,255,255,0.04)",
                              border:     "1px solid rgba(255,255,255,0.08)",
                              caretColor: gc.color,
                            }}
                            onFocus={e => e.target.style.borderColor = gc.color + "50"}
                            onBlur={e  => e.target.style.borderColor = "rgba(255,255,255,0.08)"}
                          />
                        </div>

                        {/* Status */}
                        <div
                          className="text-center py-1.5 rounded-lg text-xs font-sans font-medium"
                          style={form.status === "published" ? {
                            background: "rgba(52,211,153,0.1)",
                            border:     "1px solid rgba(52,211,153,0.25)",
                            color:      "#6ee7b7",
                          } : {
                            background: "rgba(255,255,255,0.03)",
                            border:     "1px solid rgba(255,255,255,0.07)",
                            color:      "rgba(255,255,255,0.65)",
                          }}
                        >
                          {form.status === "published" ? "✦ Publicada" : "◌ Borrador"}
                        </div>
                      </>
                    )}

                    {/* ── TAB PORTADA 3D ── */}
                    {coverTab === "cover" && (
                      <CoverPanel
                        form={form}
                        gc={gc}
                        coverMode={coverMode}
                        setCoverMode={m => {
                          setCoverMode(m)
                          // Actualizar coverFx según el modo
                          if (m === "simple") {
                            update("coverFx", { mode: "simple", layers: {} })
                          } else {
                            update("coverFx", {
                              mode: "layered",
                              layers: form.coverFx?.layers || {},
                            })
                          }
                        }}
                        onCoverChange={url => {
                          update("coverUrl", url)
                          setForm(f => {
                            const updated = { ...f, coverUrl: url }
                            if (updated.title?.trim()) doSaveDraft(updated, true)
                            return updated
                          })
                        }}
                        onLayerChange={(layer, url) => {
                          update("coverFx", {
                            mode: "layered",
                            layers: { ...form.coverFx?.layers, [layer]: url },
                          })
                        }}
                        onBackCoverChange={url => update("backCoverUrl", url)}
                        onPremiumCoverChange={url => update("premiumCoverUrl", url)}
                        onPremiumBackChange={url => update("premiumBackUrl", url)}
                      />
                    )}

                    {/* Tarjetas coleccionables: ahora viven en su propio estudio */}
                    {isServerBookId(form.id) && (
                      <motion.button whileTap={{ scale: 0.97 }}
                        onClick={() => { void leaveEditor(`/tarjetas/${form.id}`) }}
                        className="mt-4 w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-sans"
                        style={{ background: `${gc.glow}10`, color: gc.color, border: `1px dashed ${gc.color}40` }}>
                        🃏 {t("cardsOfWork")}
                      </motion.button>
                    )}

                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>}

        {/* ── PANEL DERECHO — ESCRITURA ── */}
        <div id="writing-panel" className="min-w-0 scroll-mt-16 flex-1 flex flex-col min-h-[calc(100vh-64px)]">
          <div className="flex flex-wrap items-center gap-x-4 border-b border-white/10 px-4 text-sm text-stone-200">
            <button className="min-h-11 text-amber-100" data-testid="editor-preview" onClick={()=>setTools("preview")}>Vista previa</button>
            <button className="min-h-11" data-testid="editor-organize" onClick={()=>setTools("organize")}>Índice</button>
            <button className="min-h-11" data-testid="editor-import" onClick={()=>setTools("import")}>Importar TXT</button>
            <button className="min-h-11 sm:hidden" onClick={()=>setFocusMode(!focusMode)}>{focusMode ? "Salir del enfoque" : "Enfoque"}</button>
          </div>

          {/* Tabs de capítulos */}
          {allowChapters && (
            <div
              className="flex items-center gap-1.5 px-4 py-2.5 overflow-x-auto border-b"
              style={{ borderColor: "rgba(255,255,255,0.06)" }}
            >
              {form.chapters.map((ch, i) => (
                <div key={i} className="relative group shrink-0">
                  <button
                    onClick={() => setActiveChapter(i)}
                    className="min-h-11 whitespace-nowrap rounded-lg px-3 text-xs font-sans transition-all"
                    style={activeChapter === i ? {
                      background: `${gc.glow}20`,
                      border:     `1px solid ${gc.color}45`,
                      color:      gc.color,
                    } : {
                      background: "rgba(255,255,255,0.04)",
                      border:     "1px solid rgba(255,255,255,0.07)",
                      color:      "rgba(255,255,255,0.65)",
                    }}
                  >
                    {ch.title || `Cap. ${i + 1}`}
                  </button>
                  {form.chapters.length > 1 && (
                    <button
                      onClick={() => removeChapter(i)}
                      aria-label={`Eliminar capítulo ${i + 1}`}
                      className="absolute -top-2 -right-2 w-6 h-6 rounded-full flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                      style={{ background: "rgba(180,50,50,0.8)" }}
                    >
                      <Trash2 className="w-2 h-2 text-red-200" />
                    </button>
                  )}
                </div>
              ))}
              <button
                disabled={form.chapters.length >= MAX_SECTIONS} onClick={addChapter}
                className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-sans"
                style={{
                  background: "transparent",
                  border:     "1px dashed rgba(255,255,255,0.12)",
                  color:      "rgba(255,255,255,0.65)",
                }}
              >
                <Plus className="w-3 h-3" /> Capítulo
              </button>
            </div>
          )}

          {/* Área de escritura */}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeChapter}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              className="flex flex-col flex-1 px-4 sm:px-8 py-4 gap-3"
            >
              {allowChapters && (
                <input
                  value={form.chapters[activeChapter]?.title || ""}
                  onChange={e => updateChapter(activeChapter, "title", e.target.value)}
                  placeholder={t("chapterTitlePlaceholder")}
                  className="bg-transparent text-white text-sm font-semibold font-sans outline-none border-b pb-2"
                  style={{ borderColor: "rgba(255,255,255,0.08)", caretColor: gc.color }}
                />
              )}

              <textarea
                ref={textArea}
                value={form.chapters[activeChapter]?.content || ""}
                onChange={e => updateChapter(activeChapter, "content", e.target.value)}
                aria-label={t("chapterContentPlaceholder")}
                placeholder={t("chapterContentPlaceholder")}
                className="flex-1 resize-none bg-transparent font-serif leading-[2] text-zinc-300 outline-none"
                style={{ fontSize: focusMode ? "18px" : "16px", minHeight: focusMode ? "78vh" : "60vh", caretColor: gc.color, maxWidth: focusMode ? 760 : undefined, width: "100%", marginInline: focusMode ? "auto" : undefined }}
                onFocus={e => {
                  // En móvil, evita que el teclado tape el cursor
                  setTimeout(() => e.target.scrollIntoView({ behavior: "smooth", block: "center" }), 350)
                }}
              />

              {allowChapters && <button data-testid="editor-split" className="min-h-11 self-start rounded-lg border border-white/15 px-3 text-sm text-amber-100 disabled:opacity-40"
                disabled={form.chapters.length >= MAX_SECTIONS} onMouseDown={e=>e.preventDefault()} onClick={divide}>Dividir en el cursor</button>}
              {/* Pie */}
              <div className="flex items-center justify-between py-1 border-t"
                style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <span className="text-xs text-zinc-400 font-sans">
                  {chapterWords} palabras en este capítulo
                </span>
                <span className="text-xs text-zinc-400 font-sans">
                  {totalWords} total
                </span>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      </fieldset>
    </div>
  )
}
