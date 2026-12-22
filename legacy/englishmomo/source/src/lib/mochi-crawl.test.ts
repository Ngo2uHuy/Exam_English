import { expect, it, vi } from "vitest";
import { crawlMochi, fetchMochiPage } from "./mochi-crawl";

it("enumerates returned course/lesson IDs across pages and resumes saved responses", async () => {
  const cache = new Map<string, unknown>();
  const request = vi.fn(async (path: string, params: Record<string, string>) => {
    if (path.endsWith("get-course")) return { data: [{ id: 1 }] };
    if (path.endsWith("/lesson")) return { data: [{ id: params.page === "1" ? 35 : 36 }], pagination: { total_page: 2, total: 2 } };
    return { code: 1, data: [{ id: Number(params.lesson_id) * 10 }] };
  });
  const deps = { request, load: (key: string) => cache.get(key),
    save: (key: string, _path: string, _params: Record<string, string>, body: unknown) => { cache.set(key, body); }, progress: vi.fn() };
  expect(await crawlMochi(deps)).toEqual({ courses: 1, lessons: 2, completedLessons: 2, words: 2 });
  expect(request).toHaveBeenCalledTimes(5);
  await crawlMochi(deps);
  expect(request).toHaveBeenCalledTimes(5);
});

it("stops on authentication rejection without retrying or exposing credentials", async () => {
  const fetcher = vi.fn(async () => new Response('{}', { status: 403 }));
  await expect(fetchMochiPage("/api/v5.0/lesson/words", { lesson_id: "35" },
    { authorization: "SECRET", userToken: "SECRET", privateKey: "SECRET" }, fetcher)).rejects.toThrow("authentication_403");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("honors retry-after and refuses an incomplete paginated result", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '5' } }))
    .mockResolvedValueOnce(new Response('{"data":[]}'));
  const sleep = vi.fn(async () => {});
  await fetchMochiPage("/api/v5.0/lesson", {}, { authorization: "a", userToken: "t", privateKey: "k" }, fetcher, sleep);
  expect(sleep).toHaveBeenCalledWith(5000);
  await expect(crawlMochi({ request: async () => ({ data: [{ id: 1 }], pagination: { total_page: 1, total: 2 } }),
    load: () => undefined, save: () => {}, progress: () => {} })).rejects.toThrow("pagination_incomplete");
});
