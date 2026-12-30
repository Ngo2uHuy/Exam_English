import { z } from "zod";

export const MOCHI_ORIGIN = "https://mochien-server-release.mochidemy.com";
const rowSchema = z.object({ id: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]) }).passthrough();
const pageSchema = z.object({
  code: z.number().optional(), data: z.array(rowSchema),
  pagination: z.object({ total_page: z.coerce.number().int().min(1), total: z.coerce.number().int().nonnegative().optional() }).optional(),
}).passthrough();
export type CrawlPage = z.infer<typeof pageSchema>;

export class CrawlError extends Error {
  constructor(public reason: string) { super(reason); }
}

export function parseCrawlPage(raw: unknown): CrawlPage {
  const result = pageSchema.safeParse(raw);
  if (!result.success) throw new CrawlError("invalid_response");
  if (result.data.code !== undefined && result.data.code !== 1) throw new CrawlError("api_rejected");
  return result.data;
}

type Dependencies = {
  request: (path: string, params: Record<string, string>) => Promise<unknown>;
  load: (key: string) => unknown | undefined;
  save: (key: string, path: string, params: Record<string, string>, page: CrawlPage) => void;
  progress: (counts: { courses: number; lessons: number; completedLessons: number; words: number }) => void;
};

/** Enumerate only IDs returned by the API; checkpoint each validated page. */
export async function crawlMochi(deps: Dependencies) {
  async function get(path: string, params: Record<string, string>) {
    const key = `${path}?${new URLSearchParams(params)}`;
    const cached = deps.load(key);
    const page = parseCrawlPage(cached ?? await deps.request(path, params));
    if (cached === undefined) deps.save(key, path, params, page);
    return page;
  }
  async function pages(path: string, params: Record<string, string>, paged: boolean) {
    const rows = new Map<string, CrawlPage["data"][number]>();
    let totalPages = 1;
    let expected: number | undefined;
    for (let page = 1; page <= totalPages; page++) {
      const result = await get(path, paged || page > 1 ? { ...params, page: String(page) } : params);
      if (result.pagination) {
        totalPages = result.pagination.total_page;
        expected = result.pagination.total;
        if (totalPages > 10_000) throw new CrawlError("pagination_limit");
      }
      const before = rows.size;
      for (const row of result.data) rows.set(String(row.id), row);
      if (rows.size === before && page < totalPages) throw new CrawlError("pagination_no_progress");
    }
    if (expected !== undefined && rows.size !== expected) throw new CrawlError("pagination_incomplete");
    return [...rows.values()];
  }
  const courses = await pages("/api/v5.0/course/get-course", {}, false);
  const lessons = new Map<string, CrawlPage["data"][number]>();
  const words = new Set<string>();
  let completedLessons = 0;
  for (const course of courses) {
    const rows = await pages("/api/v5.0/lesson", { course_id: String(course.id), offset: "350" }, true);
    for (const row of rows) lessons.set(String(row.id), row);
  }
  for (const lesson of lessons.values()) {
    const rows = await pages("/api/v5.0/lesson/words", { lesson_id: String(lesson.id) }, false);
    for (const row of rows) words.add(String(row.id));
    completedLessons++;
    deps.progress({ courses: courses.length, lessons: lessons.size, completedLessons, words: words.size });
  }
  return { courses: courses.length, lessons: lessons.size, completedLessons, words: words.size };
}

export async function fetchMochiPage(path: string, params: Record<string, string>, auth: { authorization: string; userToken: string; privateKey: string },
  fetcher: typeof fetch = fetch, sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms))) {
  if (!["/api/v5.0/course/get-course", "/api/v5.0/lesson", "/api/v5.0/lesson/words"].includes(path)) throw new CrawlError("unsupported_endpoint");
  const url = new URL(path, MOCHI_ORIGIN);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("user_token", auth.userToken);
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response;
    try {
      response = await fetcher(url, { method: "GET", headers: { accept: "application/json", authorization: auth.authorization, privatekey: auth.privateKey },
        redirect: "error", signal: AbortSignal.timeout(30_000) });
    } catch { throw new CrawlError("network_error"); }
    if ([401, 403].includes(response.status)) throw new CrawlError(`authentication_${response.status}`);
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      const retry = response.headers.get("retry-after");
      const retryMs = retry === null ? 0 : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      // Do not retry earlier than requested when the server asks for a long pause.
      if (retryMs > 30_000) throw new CrawlError("rate_limited_resume_later");
      await sleep(Math.max(2000 * 2 ** attempt, Number.isFinite(retryMs) ? retryMs : 0));
      continue;
    }
    if (!response.ok) throw new CrawlError(`http_${response.status}`);
    try { return await response.json(); } catch { throw new CrawlError("invalid_json"); }
  }
  throw new CrawlError("retry_exhausted");
}
