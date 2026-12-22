import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { z } from "zod";
import { extractMochi } from "../src/lib/mochi-import";

const schema = z.object({ entries: z.array(z.object({
  request: z.object({ origin: z.string(), pathname: z.string() }),
  response: z.object({ status: z.number().optional(), body: z.object({ encoding: z.string().optional(), data: z.string().optional() }).nullish() }),
})) });

function main() {
  const arg = process.argv[2];
  if (!arg) throw new Error("missing_catalog");
  const file = resolve(arg);
  if (JSON.parse(readFileSync(file, "utf8")).targetOrigin !== "https://learn.mochidemy.com") throw new Error("wrong_catalog");
  const dirs = [resolve(dirname(file), "../../.captures", basename(dirname(file))), resolve(".mochi-crawl")];
  const captures = dirs.filter(existsSync).flatMap(dir => readdirSync(dir).filter(f => /^details-.*\.json$/.test(f)).sort()
    .map(f => schema.parse(JSON.parse(readFileSync(resolve(dir, f), "utf8")))))
    .map(c => ({ entries: c.entries.filter(e => ["/api/v5.0/course/get-course", "/api/v5.0/lesson", "/api/v5.0/lesson/words"].includes(e.request.pathname)) }));
  const content = extractMochi(captures);
  const courses = content.courses.map(c => {
    const lessonIds = new Set(content.lessons.filter(l => l.course_id === c.id).map(l => l.id));
    // Filter each response before deduplication so a word can belong to multiple courses.
    const scoped = captures.map(capture => ({ entries: capture.entries.filter(e => e.request.pathname.endsWith("/lesson/words"))
      .flatMap(e => {
        if (e.response.body?.encoding !== "base64" || !e.response.body.data || e.response.status !== 200) return [];
        const body = JSON.parse(Buffer.from(e.response.body.data, "base64").toString("utf8"));
        if (!Array.isArray(body.data)) return [];
        const data = body.data.filter((w: { lesson_id?: string | number }) => lessonIds.has(String(w.lesson_id)));
        return [{ ...e, response: { ...e.response, body: { encoding: "base64", data: Buffer.from(JSON.stringify({ data })).toString("base64") } } }];
      }) }));
    const words = extractMochi(scoped).words.map(w => ({ id: w.id, term: w.content, meaningVi: w.trans,
      ipa: w.phonetic, partOfSpeech: w.position, exampleEn: w.sentence1, exampleVi: w.vi_sentence1, imageUrl: w.picture }));
    return { id: c.id, title: c.title, description: c.description, goal: c.outcome, words };
  });
  mkdirSync(resolve("data/mochi"), { recursive: true });
  writeFileSync(resolve("data/mochi/courses-and-words.json"), JSON.stringify({ courses }, null, 2) + "\n");
  console.log(JSON.stringify({ courses: courses.length, coursesWithWords: courses.filter(c => c.words.length).length,
    words: courses.reduce((sum, c) => sum + c.words.length, 0), file: "data/mochi/courses-and-words.json" }));
}
try { main(); } catch { console.error("Export thất bại: kiểm tra catalog và response nội dung."); process.exitCode = 1; }
