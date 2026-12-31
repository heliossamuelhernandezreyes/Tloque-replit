import { accountFetch as fetch } from "@/lib/account-context"
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react"
import type { BookInput, BookUpdateInput } from "@shared/routes"
import { BOOKS_PATH, BOOK_PATH, bookPath } from "@shared/book-paths"
import { createAccountStore } from "@/lib/account-store";
import { bookMetadata } from "@/lib/book-cache";
import { getOfflineContent } from "@/lib/offline";
import { AccountChangedError, accountContext } from "@/lib/account-context"

// Initialize offline storage
const store = createAccountStore("books")

export class BookConflictError extends Error {
  constructor(
    message: string,
    public readonly currentRevision: number,
  ) {
    super(message)
    this.name = "BookConflictError"
  }
}

async function mutationRoutes() {
  const owner = accountContext.requireId()
  const routes = await import("@shared/routes")
  accountContext.assertCurrent(owner)
  return routes
}

export function useBooks(search = "", enabled = true) {
  const query = useInfiniteQuery({
    queryKey: [BOOKS_PATH, "pages", search],
    enabled,
    initialPageParam: "",
    getNextPageParam: (page: { books: any[]; next: string; cached: boolean }) => page.next || undefined,
    queryFn: async ({ pageParam, signal }) => {
      let response: Response | undefined
      try {
        response = await fetch(`${BOOKS_PATH}?limit=50${search ? `&search=${encodeURIComponent(search)}` : ""}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""}`, { credentials: "include", signal });
        if (!response.ok) throw new Error("Failed to fetch books");
        const data = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid book catalogue")

        // Cache for offline
        try { if (!pageParam && !search) await store.setItem("books_list", data) }
        catch (error) { if (error instanceof AccountChangedError) throw error }
        return { books: data, next: response.headers.get("X-Next-Cursor") || "", cached: false };
      } catch (error) {
        if (signal.aborted || error instanceof AccountChangedError || pageParam || response?.status === 401 || response?.status === 403) throw error
        const cached = await store.getItem("books_list");
        if (Array.isArray(cached)) return { books: cached, next: "", cached: true };
        throw error;
      }
    },
  });
  const data = useMemo(() => query.data?.pages.flatMap(page => page.books), [query.data])
  return { ...query, data, usingCachedBooks: query.data?.pages.some(page => page.cached) ?? false }
}

export function useMyBooks(enabled = true) {
  return useQuery({
    queryKey: ["/api/books/mine"], enabled,
    queryFn: async () => {
      const response = await fetch("/api/books/mine", { credentials: "include" })
      if (!response.ok) throw new Error("No se pudieron cargar tus obras")
      const data = await response.json()
      if (!Array.isArray(data)) throw new Error("El catálogo de tus obras no es válido. Reintenta la carga.")
      return data as any[]
    },
  })
}

export function useBook(id: number | null) {
  return useQuery({
    queryKey: [BOOK_PATH, id],
    queryFn: async ({ signal }) => {
      if (!id || isNaN(id)) return null
      const url = bookPath(id)
      try {
        const res = await fetch(url, { credentials: "include", signal });
        if ([401, 403, 404].includes(res.status)) return null;
        if (!res.ok) throw new Error("Failed to fetch book");
        const data = await res.json();
        try { await store.setItem(`book_${id}`, bookMetadata(data)) }
        catch (error) { if (error instanceof AccountChangedError) throw error }
        return data;
      } catch (error) {
        if (signal.aborted || error instanceof AccountChangedError) throw error
        const cached = await store.getItem<any>(`book_${id}`)
        // Legacy query caches may contain full text. They cannot authorize a download.
        if (cached) await store.setItem(`book_${id}`, bookMetadata(cached))
        const downloaded = await getOfflineContent(id)
        const metadata = downloaded?.metadata ?? (cached ? bookMetadata(cached) : null)
        if (downloaded && metadata) return { ...metadata, ...downloaded, id, hasOfflineContent: true }
        throw error;
      }
    },
    enabled: !!id && !isNaN(id),
  });
}

export function useCreateBook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: BookInput) => {
      const { api } = await mutationRoutes()
      const validated = api.books.create.input.parse(data);
      const res = await fetch(api.books.create.path, {
        method: api.books.create.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated),
        credentials: "include",
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to create book");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [BOOKS_PATH] });
      queryClient.invalidateQueries({ queryKey: ["/api/books/mine"] });
    },
  });
}

export function useUpdateBook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: number } & BookUpdateInput) => {
      const { api, buildUrl } = await mutationRoutes()
      const validated = api.books.update.input.parse(updates);
      const url = buildUrl(api.books.update.path, { id });
      const res = await fetch(url, {
        method: api.books.update.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated),
        credentials: "include",
      });

      if (!res.ok) {
        const error = await res.json().catch(() => ({})) as { message?: string; currentRevision?: number }
        if (res.status === 409 && Number.isInteger(error.currentRevision)) {
          throw new BookConflictError(
            error.message || "El manuscrito cambió en otra sesión",
            Number(error.currentRevision),
          )
        }
        throw new Error(error.message || "Failed to update book");
      }

      const updatedBook = await res.json();
      // Update local cache
      try { await store.setItem(`book_${id}`, bookMetadata(updatedBook)) }
      catch (error) { if (error instanceof AccountChangedError) throw error }
      return updatedBook;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: [BOOKS_PATH] });
      queryClient.invalidateQueries({ queryKey: [BOOK_PATH, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/books/mine"] });
    },
  });
}

export function useDeleteBook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const url = bookPath(id)
      const res = await fetch(url, { 
        method: "DELETE",
        credentials: "include" 
      });

      if (!res.ok) throw new Error("Failed to delete book");
      // Remove from offline cache
      try { await store.removeItem(`book_${id}`) }
      catch (error) { if (error instanceof AccountChangedError) throw error }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [BOOKS_PATH] });
      queryClient.invalidateQueries({ queryKey: ["/api/books/mine"] });
    },
  });
}
