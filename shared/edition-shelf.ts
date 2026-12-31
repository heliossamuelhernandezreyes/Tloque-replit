type StorageArea = Pick<Storage, "getItem" | "setItem">
type Edition = { gutenbergId: number; title: string; author: string }
const key = "gutenberg:shelf"
const clean = (item: Edition) => ({ gutenbergId: item.gutenbergId, title: item.title.slice(0,200), author: item.author.slice(0,160) })
export function editionShelf(store: StorageArea): Edition[] {
  try {
    const items = JSON.parse(store.getItem(key) || "[]")
    const ids = new Set<number>()
    return !Array.isArray(items) ? [] : items.filter(item =>
      Number.isSafeInteger(item?.gutenbergId) && item.gutenbergId > 0 && item.gutenbergId < 1e9 &&
      typeof item.title === "string" && typeof item.author === "string" &&
      !ids.has(item.gutenbergId) && ids.add(item.gutenbergId)).slice(0, 40).map(clean)
  } catch { return [] }
}
export function pinEdition(store: StorageArea, book: Edition, pin: boolean) {
  const rest = editionShelf(store).filter(b => b.gutenbergId !== book.gutenbergId)
  if (pin && rest.length >= 40) return "full"
  try {
    store.setItem(key, JSON.stringify(pin ? [clean(book), ...rest] : rest))
    return "ok"
  } catch { return "unavailable" }
}
