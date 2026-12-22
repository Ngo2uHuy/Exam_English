import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { upsertCourse, upsertLesson, upsertWord } from "../src/lib/content";

const COLUMNS = [
  "course_slug",
  "course_title",
  "lesson_title",
  "term",
  "ipa",
  "part_of_speech",
  "meaning_vi",
  "example_en",
  "example_vi",
  "image_url",
] as const;

const rowSchema = z.object({
  course_slug: z.string().min(1),
  course_title: z.string().min(1),
  lesson_title: z.string().min(1),
  term: z.string().min(1),
  ipa: z.string(),
  part_of_speech: z.string().min(1),
  meaning_vi: z.string().min(1),
  example_en: z.string(),
  example_vi: z.string(),
  image_url: z.string(),
  lesson_subtitle: z.string().optional(),
  lesson_emoji: z.string().optional(),
});

interface ParsedRow {
  line: number;
  fields: string[];
}

/** Parser CSV nhỏ: hỗ trợ ô đặt trong dấu nháy kép, dấu phẩy và xuống dòng trong ô, "" là nháy kép. */
export function parseCsv(text: string): ParsedRow[] {
  const rows: ParsedRow[] = [];
  let fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;

  const endRow = () => {
    fields.push(cur);
    cur = "";
    if (fields.some((f) => f.trim() !== "")) rows.push({ line: rowLine, fields });
    fields = [];
  };

  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cur += ch;
      }
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else if (ch === "\r") {
      continue;
    } else if (ch === "\n") {
      endRow();
      line++;
      rowLine = line;
    } else cur += ch;
  }
  endRow();
  return rows;
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("Cách dùng: npm run import -- path/to/file.csv");
    process.exit(1);
  }
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  const cols = header?.fields.map((c) => c.trim()) ?? [];
  const missing = COLUMNS.filter((c) => !cols.includes(c));
  if (missing.length) {
    console.error(`Thiếu cột: ${missing.join(", ")}`);
    process.exit(1);
  }

  const db = new PrismaClient();
  let ok = 0;
  let bad = 0;
  try {
    for (const r of rows) {
      const obj = Object.fromEntries(cols.map((c, i) => [c, (r.fields[i] ?? "").trim()]));
      const parsed = rowSchema.safeParse(obj);
      if (!parsed.success) {
        bad++;
        const why = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
        console.error(`Dòng ${r.line}: bỏ qua, dữ liệu không hợp lệ (${why})`);
        continue;
      }
      const d = parsed.data;
      const course = await upsertCourse(db, { slug: d.course_slug, title: d.course_title });
      const lesson = await upsertLesson(db, course.id, d.lesson_title, undefined, {
        subtitle: d.lesson_subtitle,
        emoji: d.lesson_emoji,
      });
      await upsertWord(db, lesson.id, {
        term: d.term,
        ipa: d.ipa,
        partOfSpeech: d.part_of_speech,
        meaningVi: d.meaning_vi,
        exampleEn: d.example_en,
        exampleVi: d.example_vi,
        imageUrl: d.image_url,
      });
      ok++;
    }
  } finally {
    await db.$disconnect();
  }
  console.log(`Đã nhập ${ok} từ, bỏ qua ${bad} dòng lỗi.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
