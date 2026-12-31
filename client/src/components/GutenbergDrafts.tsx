import { useInfiniteQuery } from "@tanstack/react-query"
import { accountFetch } from "@/lib/account-context"
import { useSettings } from "@/context/SettingsContext"
import { useAuth } from "@/hooks/useAuth"

type Entry = { id: number; gutenbergId: number; title: string; author: string; status: "draft" }

export default function GutenbergDrafts({go}: {go: (url: string) => void}) {
  const { settings } = useSettings()
  const { user, can } = useAuth()
  const admin = can("manageCatalog") && (settings.adminMode ?? true)
  const es = settings.language === "es"
  const queue = useInfiniteQuery({
    queryKey: ["/api/admin/books/all", "gutenberg-drafts", user?.id],
    enabled: admin, initialPageParam: "", gcTime: 0, staleTime: 0, retry: false,
    queryFn: async ({pageParam, signal}) => {
      const res = await accountFetch("/api/admin/books/all?status=gutenberg-drafts" + (pageParam ? "&before=" + pageParam : ""),
        {credentials:"include", signal, cache:"no-store"})
      if (!res.ok) throw Error("Gutenberg drafts unavailable")
      const rows = await res.json()
      if (!Array.isArray(rows) || !rows.every(b => b && Number.isSafeInteger(b.id) && b.id > 0 &&
        Number.isSafeInteger(b.gutenbergId) && b.gutenbergId > 0 && b.status === "draft" &&
        typeof b.title === "string" && typeof b.author === "string")) throw Error("Invalid Gutenberg draft list")
      const next = res.headers.get("X-Next-Cursor")
      return { entries: rows as Entry[], next: next && rows.length && next === String(rows.at(-1).id) &&
        (!pageParam || Number(next) < Number(pageParam)) ? next : undefined }
    },
    getNextPageParam: page => page.next,
  })
  if (!admin) return null
  const entries = queue.data?.pages.flatMap(p => p.entries) ?? []
  if (!queue.isPending && !queue.isError && !entries.length) return null
  const action = "min-h-11 rounded-lg border border-white/15 px-3 text-sm text-stone-200"
  return <section className="space-y-2 rounded-2xl border border-amber-200/20 p-3" data-testid="gb-drafts">
    <p className="text-xs uppercase tracking-wider text-amber-200">{es ? "Administración" : "Administration"}</p>
    <h3 className="font-serif text-xl">{es ? "Borradores de Gutenberg" : "Gutenberg drafts"}</h3>
    {queue.isPending && <p role="status">{es ? "Buscando ediciones…" : "Loading editions…"}</p>}
    {entries.map(book => <button key={book.id} data-testid={"gb-edit-" + book.id}
      className="block min-h-11 w-full border-t border-white/10 py-2 text-start hover:bg-white/5"
      onClick={() => go("/editor?id=" + book.id + "&source=server&status=draft")}>
      <span className="block truncate text-base" dir="auto">{book.title}</span>
      <span className="block truncate text-sm text-stone-300">#{book.gutenbergId} · {book.author}</span>
    </button>)}
    {queue.isError && !queue.isFetchNextPageError && <button className={action} onClick={() => void queue.refetch()}>
      {es ? "Reintentar carga" : "Retry loading"}</button>}
    {queue.hasNextPage && <button className={action} disabled={queue.isFetching} onClick={() => void queue.fetchNextPage()}>
      {queue.isFetchNextPageError ? (es ? "Reintentar" : "Retry") : (es ? "Más ediciones" : "More editions")}</button>}
  </section>
}
