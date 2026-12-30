export interface Paged {
  page: number;
  pages: number;
  total: number;
  /** How many rows come before this page. */
  skip: number;
  size: number;
}

/** Works out which page an address asks for. Anything that isn't a page, or is past the end, lands on the nearest real one. */
export function paged(asked: unknown, total: number, size: number): Paged {
  const pages = Math.max(1, Math.ceil(total / size));
  const wanted = typeof asked === "string" && /^\d{1,9}$/.test(asked) ? Number(asked) : 1;
  const page = Math.min(Math.max(wanted, 1), pages);
  return { page, pages, total, skip: (page - 1) * size, size };
}
