/** One accounting unit represents 20 Tintas. Prices are stored in MXN cents. */
export const TINTA_PACKS = [
  { id: "entrada", tinta: 10, cents: 2_000, label: "Entrada", recommended: true },
  { id: "gota", tinta: 15, cents: 3_000, label: "Gota", recommended: false },
  { id: "tintero", tinta: 20, cents: 4_000, label: "Tintero", recommended: false },
  { id: "biblioteca", tinta: 50, cents: 10_000, label: "Biblioteca", recommended: false },
  { id: "archivo", tinta: 100, cents: 20_000, label: "Archivo", recommended: false },
] as const

export const DEFAULT_PRICES = {
  support: { cents: 2000, currency: "mxn", tinta: 10 },
  sale:    { cents: 2000, currency: "mxn", tinta: 10 },
} as const
export const STORY_SUPPORT = { cents: 1000, currency: "mxn", tinta: 5 } as const
export function editionPrice(kind: "support" | "sale", story: boolean) {
  return { ...(kind === "support" && story ? STORY_SUPPORT : DEFAULT_PRICES[kind]), isStory: story }
}
export const SUPPORT_BPS = { book: 9000, story: 5000 } as const
export const DIRECT_SUPPORT_BPS = { book: 5000, story: 3000 } as const
