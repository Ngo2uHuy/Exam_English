import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { PrismaClient } from "@prisma/client";
import { extractMochi } from "../src/lib/mochi-import";

async function main() {
  const catalogPath = process.argv[2];
  if (!catalogPath) throw new Error("Cách dùng: npm run import:mochi -- path/to/apis.json [--apply]");
  const file = resolve(catalogPath);
  const catalog = JSON.parse(readFileSync(file, "utf8"));
  if (catalog.targetOrigin !== "https://learn.mochidemy.com") throw new Error("Catalog không thuộc Mochidemy.");
  const site = basename(dirname(file));
  const captureDir = resolve(dirname(file), "../../.captures", site);
  const files = readdirSync(captureDir).filter((f) => /^details-.*\.json$/.test(f)).sort();
  if (!files.length) throw new Error("Không có response gốc trong .captures.");
  const localDir = resolve(".mochi-crawl");
  const localFiles = existsSync(localDir) ? readdirSync(localDir).filter(f => /^details-.*\.json$/.test(f)).sort() : [];
  const data = extractMochi([...files.map((f) => resolve(captureDir, f)), ...localFiles.map(f => resolve(localDir, f))]
    .map(f => JSON.parse(readFileSync(f, "utf8"))));
  if (!data.courses.length) throw new Error("Không tìm thấy danh sách khóa học hợp lệ.");
  const courseIds = new Set(data.courses.map((c) => c.id));
  const lessons = data.lessons.filter((l) => courseIds.has(l.course_id));
  const lessonIds = new Set(lessons.map((l) => l.id));
  const unassigned = data.words.filter((w) => !w.lesson_id || !lessonIds.has(w.lesson_id));
  const report = { source: file, captureFiles: files.length + localFiles.length, courses: data.courses.length, lessons: lessons.length,
    words: data.words.length, unassignedWords: unassigned.length,
    lessonsWithoutWords: lessons.filter((l) => !data.words.some((w) => w.lesson_id === l.id)).length,
    droppedRequests: data.dropped, invalidRecords: data.invalid, applied: false };
  if (process.argv.includes("--apply")) {
    const db = new PrismaClient();
    try {
      await db.$transaction(async (tx) => {
        for (const c of data.courses) {
          const fields = { title: c.title, description: c.description, goal: c.outcome, order: Math.max(0, (c.sort ?? 1) - 1) };
          await tx.course.upsert({ where: { slug: `mochi-${c.id}` }, create: { id: `mochi-course-${c.id}`, slug: `mochi-${c.id}`, ...fields }, update: fields });
        }
        for (const l of lessons) {
          const fields = { title: l.title, subtitle: l.description.replace(/^\d+\s*\.\s*/, ""), imageUrl: l.image, order: Math.max(0, (l.sort ?? 1) - 1) };
          await tx.lesson.upsert({ where: { id: `mochi-lesson-${l.id}` }, create: { id: `mochi-lesson-${l.id}`, courseId: `mochi-course-${l.course_id}`, ...fields }, update: fields });
        }
        if (unassigned.length) {
          await tx.course.upsert({ where: { slug: "mochi-collected" }, create: { id: "mochi-collected", slug: "mochi-collected", title: "Từ vựng bổ sung", goal: "Mở rộng vốn từ", description: "Từ vựng đã thu thập, chưa xác định bài học gốc", order: 1000 }, update: {} });
          await tx.lesson.upsert({ where: { id: "mochi-unassigned" }, create: { id: "mochi-unassigned", courseId: "mochi-collected", title: "Từ vựng bổ sung" }, update: {} });
        }
        for (const w of data.words) {
          const fields = { term: w.content, ipa: w.phonetic, partOfSpeech: w.position, meaningVi: w.trans, exampleEn: w.sentence1, exampleVi: w.vi_sentence1, imageUrl: w.picture };
          const lessonId = w.lesson_id && lessonIds.has(w.lesson_id) ? `mochi-lesson-${w.lesson_id}` : "mochi-unassigned";
          await tx.word.upsert({ where: { id: `mochi-word-${w.id}` }, create: { id: `mochi-word-${w.id}`, lessonId, ...fields }, update: { ...fields, ...(lessonId !== "mochi-unassigned" ? { lessonId } : {}) } });
        }
      }, { timeout: 60_000 });
      report.applied = true;
    } finally { await db.$disconnect(); }
  }
  mkdirSync(resolve("data/mochi"), { recursive: true });
  // Store only whitelisted learning content, never raw captures or account fields.
  writeFileSync(resolve("data/mochi/content.json"), JSON.stringify({ courses: data.courses, lessons, words: data.words }, null, 2) + "\n");
  writeFileSync(resolve("data/mochi/report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}

main().catch(() => { console.error("Import thất bại. Kiểm tra đường dẫn catalog, response .captures và cấu hình database; không nhập dữ liệu thô vào log."); process.exitCode = 1; });
