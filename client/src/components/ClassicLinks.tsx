import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link2, X } from "lucide-react"
import { accountFetch } from "@/lib/account-context"

type Work = { id: number; title: string; author: string; status: string; linked: boolean; credited: boolean }
type Page = { books: Work[]; next: number | null }

export default function ClassicLinks({ name, profileUrl, worksUrl }: { name: string; profileUrl: string; worksUrl: string }) {
  const modal = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState("")
  const [query, setQuery] = useState("")
  const [pages, setPages] = useState<number[]>([])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const url = "/api/admin/authors/" + encodeURIComponent(name) + "/works"
  const cursor = pages.at(-1)
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(term.trim()); setPages([]) }, 250)
    return () => clearTimeout(timer)
  }, [term])
  const { data, isLoading, error, refetch } = useQuery<Page>({
    queryKey: [url, query, cursor], enabled: open, retry: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ q: query })
      if (cursor) params.set("before", String(cursor))
      const response = await accountFetch(url + "?" + params, { signal })
      if (!response.ok) throw new Error("No se pudo consultar la biblioteca.")
      return response.json()
    },
  })
  async function toggle(work: Work) {
    setMessage("")
    setSaving(true)
    try {
      const response = await accountFetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookId: work.id, linked: !work.linked }),
      })
      if (!response.ok) throw new Error((await response.json()).message || "No se pudo guardar el vínculo.")
      setMessage(work.linked ? "Vínculo retirado. El libro se conserva." : "Obra vinculada a " + name + ".")
      await Promise.all([url, profileUrl, worksUrl].map(key => client.invalidateQueries({ queryKey: [key] })))
    } catch (e) { setMessage(e instanceof Error ? e.message : "Revisa la conexión y vuelve a intentarlo.") }
    finally { setSaving(false) }
  }
  return <>
    <button type="button" onClick={() => { setOpen(true); modal.current?.showModal() }}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-200/30 px-4 text-sm text-amber-100"><Link2 size={16} />Vincular obras importadas</button>
    <dialog ref={modal} aria-labelledby="works-heading" onClose={() => setOpen(false)}
      className="m-auto max-h-[88dvh] w-[min(92vw,34rem)] overflow-y-auto rounded-2xl border border-white/15 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/75">
      <div className="flex items-start justify-between gap-2">
        <h2 id="works-heading" className="break-words font-display text-xl">Obras de {name}</h2>
        <button type="button" aria-label="Cerrar" className="grid h-11 w-11 shrink-0 place-items-center" onClick={() => modal.current?.close()}><X size={18} /></button>
      </div>
      <p className="mb-3 text-sm text-zinc-300">Vincula ediciones de Gutenberg a esta ficha. Se conservan los créditos originales y los borradores siguen privados.</p>
      <input type="search" aria-label="Buscar en obras importadas" maxLength={120} value={term} onChange={e => setTerm(e.target.value)}
        className="min-h-11 w-full rounded-lg border border-white/20 bg-black p-3" placeholder="Título o autor" />
      <p role="status" className="my-2 text-sm text-amber-100">{isLoading ? "Buscando…" : message}</p>
      {error && <button type="button" onClick={() => void refetch()}>No se pudo cargar. Reintentar</button>}
      {data?.books.length === 0 && <p className="py-3 text-sm">No hay ediciones disponibles con esa búsqueda.</p>}
      <ul className="divide-y divide-white/10">{data?.books.map(work => <li key={work.id} className="flex items-center justify-between gap-2 py-3">
        <div className="min-w-0 break-words"><p>{work.title}</p><p className="text-sm text-zinc-400">{work.author}{work.status === "draft" && " · Borrador"}</p></div>
        {work.credited && !work.linked ? <span className="text-xs text-zinc-400">Crédito original</span> :
          <button type="button" disabled={saving} onClick={() => void toggle(work)} className="min-h-11 shrink-0 rounded-xl bg-amber-100/10 px-3 text-sm text-amber-100 disabled:opacity-50">{work.linked ? "Desvincular" : "Vincular"}</button>}
      </li>)}</ul>
      <div className="flex justify-between text-sm text-amber-100">
        {cursor && <button type="button" className="min-h-11" onClick={() => setPages(pages.slice(0,-1))}>Anterior</button>}
        {data?.next && <button type="button" className="ml-auto min-h-11" onClick={() => setPages([...pages, data.next!])}>Siguiente</button>}
      </div>
    </dialog>
  </>
}
