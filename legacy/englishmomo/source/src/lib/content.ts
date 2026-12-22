import type { PrismaClient } from "@prisma/client";

export interface WordInput {
  term: string;
  ipa: string;
  partOfSpeech: string;
  meaningVi: string;
  exampleEn: string;
  exampleVi: string;
  imageUrl?: string | null;
}

export async function upsertCourse(
  db: PrismaClient,
  data: { slug: string; title: string; goal?: string; description?: string; order?: number },
) {
  const existing = await db.course.findUnique({ where: { slug: data.slug } });
  if (existing) {
    return db.course.update({
      where: { id: existing.id },
      data: {
        title: data.title,
        ...(data.goal !== undefined && { goal: data.goal }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.order !== undefined && { order: data.order }),
      },
    });
  }
  return db.course.create({
    data: {
      slug: data.slug,
      title: data.title,
      goal: data.goal ?? "",
      description: data.description ?? "",
      order: data.order ?? (await db.course.count()),
    },
  });
}

export async function upsertLesson(
  db: PrismaClient,
  courseId: string,
  title: string,
  order?: number,
  extra: { subtitle?: string; emoji?: string; imageUrl?: string | null } = {},
) {
  const fields = {
    ...(extra.subtitle && { subtitle: extra.subtitle }),
    ...(extra.emoji && { emoji: extra.emoji }),
    ...(extra.imageUrl && { imageUrl: extra.imageUrl }),
  };
  const existing = await db.lesson.findFirst({ where: { courseId, title } });
  if (existing) {
    return db.lesson.update({
      where: { id: existing.id },
      data: { ...fields, ...(order !== undefined && { order }) },
    });
  }
  return db.lesson.create({
    data: {
      courseId,
      title,
      ...fields,
      order: order ?? (await db.lesson.count({ where: { courseId } })),
    },
  });
}

/** Cập nhật theo (lessonId, term) để không mất tiến độ học của người dùng khi nạp lại. */
export async function upsertWord(db: PrismaClient, lessonId: string, w: WordInput) {
  const data = { ...w, imageUrl: w.imageUrl || null };
  const existing = await db.word.findFirst({ where: { lessonId, term: w.term } });
  if (existing) return db.word.update({ where: { id: existing.id }, data });
  return db.word.create({ data: { lessonId, ...data } });
}
