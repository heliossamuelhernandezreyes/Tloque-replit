// Keep read-only clients independent of the manuscript validation schemas.
export const BOOKS_PATH = "/api/books"
export const BOOK_PATH = "/api/books/:id"
export const bookPath = (id: number) => BOOK_PATH.replace(":id", String(id))
