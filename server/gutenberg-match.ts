// A single insertion, omission, substitution or adjacent swap in a long word.
// Linear cost; never turn a user query into a regular expression.
function closeWord(word: string, token: string): boolean {
  if (token.length < 5 || token.length > 48 || Math.abs(word.length - token.length) > 1) return false
  let i = 0
  while (i < token.length && token[i] === word[i]) i++
  if (word.length === token.length) {
    if (word.slice(i + 1) === token.slice(i + 1)) return true
    return word[i] === token[i + 1] && word[i + 1] === token[i] && word.slice(i + 2) === token.slice(i + 2)
  }
  return word.length < token.length ? word.slice(i) === token.slice(i + 1) : word.slice(i + 1) === token.slice(i)
}
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const articles = new Set("el la los las de del en y un una por the a an of and le les du des et".split(" "))

export function catalogMatcher(query: string, flexible = false) {
  const raw = [...new Set(fold(query).split(" ").filter(Boolean))]
  const useful = flexible ? raw.filter(t => !articles.has(t)) : raw
  const terms = (useful.length ? useful : raw).sort((a, b) => b.length - a.length)
  return (title: string, author: string) => {
    if (!terms.length) return !query.trim()
    const text = fold(title + " " + author)
    let missing = ""
    for (const token of terms) {
      if (text.includes(token)) continue
      if (!flexible || missing || token.length < 5 || /^\d+$/.test(token)) return false
      missing = token
    }
    return !missing || text.split(" ").some(word => closeWord(word, missing))
  }
}
