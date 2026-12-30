import { useRef, useState } from "react"
import { History, X } from "lucide-react"
import { accountFetch } from "@/lib/account-context"

type Edition = { revision: number; changeType: string; createdAt: string }
const labels: Record<string,string> = { create: "Primera edición", update: "Cambios", publish: "Publicación", unpublish: "Retirada", restore: "Restauración" }

export default function RevisionHistory({ id, revision, restore, backup }: {
  id: number; revision: number; restore: (target: number) => Promise<void>; backup: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<Edition[]>([])
  const [before, setBefore] = useState<number | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function list(cursor?: number) {
    setBusy(true); setError("")
    if (!cursor) { setRows([]); setSelected(null); setBefore(null) }
    try {
      const res = await accountFetch(`/api/books/${id}/revisions` + (cursor ? "?before=" + cursor : ""))
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "No se pudo abrir el historial.")
      if (data.currentRevision !== revision) throw new Error("La obra cambió en otra sesión. Guarda una copia local y recarga la página.")
      setRows(old => cursor ? [...old, ...data.revisions] : data.revisions)
      setBefore(data.nextBefore)
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo abrir el historial.") }
    finally { setBusy(false) }
  }
  async function confirm() {
    if (!selected || busy) return
    setError(""); setBusy(true)
    try {
      await restore(selected)
      dialog.current?.close()
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo restaurar la revisión.") }
    finally { setBusy(false) }
  }
  return <>
    <button type="button" title="Historial de versiones" aria-label="Historial de versiones" className="grid min-h-11 min-w-10 place-items-center rounded-lg text-amber-100 hover:bg-white/10"
      onClick={() => { dialog.current?.showModal(); void list() }}><History size={17} /></button>
    <dialog ref={dialog} onCancel={e => { if (busy) e.preventDefault() }} aria-labelledby="revision-heading"
      className="m-auto max-h-[85dvh] w-[min(92vw,30rem)] overflow-y-auto rounded-2xl border border-white/15 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/75">
      <div className="flex items-center justify-between gap-2">
        <h2 id="revision-heading" className="font-display text-xl">Historial de versiones</h2>
        <button type="button" disabled={busy} aria-label="Cerrar historial" className="grid h-11 w-11 place-items-center" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </div>
      <p className="mb-3 text-sm text-zinc-300">Revisión actual {revision} · El autoguardado conserva un borrador aparte.</p>
      <button type="button" onClick={backup} className="min-h-11 text-sm text-amber-100 underline underline-offset-4">Descargar mi borrador actual (.json)</button>
      {error && <p role="alert" className="my-2 text-sm text-rose-200">{error}</p>}
      {selected ? <div className="mt-3 rounded-xl bg-white/5 p-4">
        <h3>Recuperar revisión {selected}</h3>
        <p className="my-3 text-sm text-zinc-300">Se reemplazará el borrador privado actual. La publicación y las versiones guardadas en el historial se conservarán.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => { setSelected(null); setError("") }} className="min-h-11 rounded-xl px-3 text-sm">Cancelar</button>
          <button type="button" disabled={busy} onClick={() => void confirm()} className="min-h-11 rounded-xl bg-amber-100 px-3 text-sm font-semibold text-black">{busy ? "Recuperando…" : "Recuperar como borrador"}</button>
        </div>
      </div> : <>
        <ul className="divide-y divide-white/10">{rows.map(r => <li key={r.revision} className="flex items-center justify-between gap-3 py-3">
          <div><p>R{r.revision} · {labels[r.changeType] || "Edición"}</p><time className="text-xs text-zinc-400" dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString("es-MX")}</time></div>
          <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-amber-100/20 px-2 text-sm text-amber-100" onClick={() => { setSelected(r.revision); dialog.current?.scrollTo(0,0) }}>Recuperar</button>
        </li>)}</ul>
        {busy && <p role="status">Cargando historial…</p>}
        {before && <button type="button" disabled={busy} onClick={() => void list(before)} className="min-h-11 text-sm text-amber-100">Ver versiones anteriores</button>}
      </>}
    </dialog>
  </>
}
