import { z } from "zod";

const id = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String);
const text = z.string().nullish().transform((v) => v ?? "");
const url = text.transform((v) => /^https?:\/\//.test(v) ? v : null);
const courseSchema = z.object({ id, title: z.string().min(1), description: text, outcome: text, sort: z.number().nullish() });
const lessonSchema = z.object({ id, course_id: id, title: z.string().min(1), description: text, image: url, sort: z.number().nullish() });
const wordSchema = z.object({ id, lesson_id: id.nullish(), content: z.string().min(1), trans: z.string().min(1),
  position: text, phonetic: text, sentence1: text, vi_sentence1: text, picture: url });
const captureSchema = z.object({ dropped: z.number().optional(), entries: z.array(z.object({
  request: z.object({ origin: z.string(), pathname: z.string() }),
  response: z.object({ status: z.number().optional(), body: z.object({ encoding: z.string().optional(), data: z.string().optional() }).nullish() }),
})) });

export function extractMochi(captures: unknown[]) {
  const courses = new Map<string, z.infer<typeof courseSchema>>();
  const lessons = new Map<string, z.infer<typeof lessonSchema>>();
  const words = new Map<string, z.infer<typeof wordSchema>>();
  let dropped = 0;
  let invalid = 0;
  for (const raw of captures) {
    const capture = captureSchema.parse(raw);
    dropped += capture.dropped ?? 0;
    for (const e of capture.entries) {
      if (e.request.origin !== "https://mochien-server-release.mochidemy.com" || e.response.status !== 200) continue;
      const path = e.request.pathname;
      if (!["/api/v5.0/course/get-course", "/api/v5.0/lesson", "/api/v5.0/lesson/words", "/api/v5.0/words/page-beta", "/api/v5.0/words/get-word-review"].includes(path)) continue;
      if (!e.response.body?.data || e.response.body.encoding !== "base64") { invalid++; continue; }
      let body;
      try { body = JSON.parse(Buffer.from(e.response.body.data, "base64").toString("utf8")); }
      catch { invalid++; continue; }
      if (!body || (body.code !== undefined && body.code !== 1)) { invalid++; continue; }
      const rows = path.endsWith("/page-beta") ? body.data?.list_words : body.data;
      if (!Array.isArray(rows)) { invalid++; continue; }
      for (const row of rows) {
        if (path.endsWith("/get-course")) {
          const parsed = courseSchema.safeParse(row);
          if (parsed.success) courses.set(parsed.data.id, parsed.data); else invalid++;
        } else if (path === "/api/v5.0/lesson") {
          const parsed = lessonSchema.safeParse(row);
          if (parsed.success) lessons.set(parsed.data.id, parsed.data); else invalid++;
        } else {
          const parsed = wordSchema.safeParse(row);
          if (!parsed.success) { invalid++; continue; }
          const w = parsed.data;
          const prev = words.get(w.id);
          // A summary response must not erase richer lesson/review content.
          words.set(w.id, prev ? { ...w, lesson_id: w.lesson_id ?? prev.lesson_id,
            sentence1: w.sentence1 || prev.sentence1, vi_sentence1: w.vi_sentence1 || prev.vi_sentence1,
            phonetic: w.phonetic || prev.phonetic, position: w.position || prev.position, picture: w.picture || prev.picture } : w);
        }
      }
    }
  }
  return { courses: [...courses.values()], lessons: [...lessons.values()], words: [...words.values()], dropped, invalid };
}
