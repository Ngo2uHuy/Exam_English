"use server";

import { Rating } from "ts-fsrs";
import { z } from "zod";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { gradeFromAnswer, scheduleReview } from "@/lib/srs";

const idSchema = z.string().min(1);
// Chặn giá trị bất thường (tab bị treo...) làm lệch việc chấm Hard/Good.
const elapsedSchema = z.number().finite().nonnegative().optional().transform((v) => (v === undefined ? v : Math.min(v, 10 * 60 * 1000)));

/** Từ trả lời đúng trong phiên học: tạo UserWord từ thẻ mới (nếu đã có thì giữ nguyên). */
export async function learnWord(wordId: string, elapsedMs?: number): Promise<void> {
  const userId = await requireUserId();
  const id = idSchema.parse(wordId);
  const elapsed = elapsedSchema.parse(elapsedMs);
  if (!(await prisma.word.findUnique({ where: { id }, select: { id: true } }))) return;

  const data = scheduleReview(null, gradeFromAnswer(true, elapsed));
  await prisma.userWord.upsert({
    where: { userId_wordId: { userId, wordId: id } },
    create: { userId, wordId: id, ...data, correctCount: 1 },
    update: {},
  });
}

/** Ghi kết quả lần trả lời đầu tiên của một từ trong phiên ôn tập. */
export async function reviewWord(wordId: string, correct: boolean, elapsedMs?: number): Promise<void> {
  const userId = await requireUserId();
  const id = idSchema.parse(wordId);
  const elapsed = elapsedSchema.parse(elapsedMs);
  const uw = await prisma.userWord.findUnique({
    where: { userId_wordId: { userId, wordId: id } },
  });
  if (!uw) return;

  const data = scheduleReview(uw, gradeFromAnswer(correct, elapsed));
  await prisma.userWord.update({
    where: { userId_wordId: { userId, wordId: id } },
    data: {
      ...data,
      ...(correct ? { correctCount: { increment: 1 } } : { wrongCount: { increment: 1 } }),
    },
  });
}

/** "Mình đã thuộc từ này": chấm Easy. */
export async function markWordKnown(wordId: string): Promise<void> {
  const userId = await requireUserId();
  const id = idSchema.parse(wordId);
  if (!(await prisma.word.findUnique({ where: { id }, select: { id: true } }))) return;

  const existing = await prisma.userWord.findUnique({
    where: { userId_wordId: { userId, wordId: id } },
  });
  const data = scheduleReview(existing, Rating.Easy);
  await prisma.userWord.upsert({
    where: { userId_wordId: { userId, wordId: id } },
    create: { userId, wordId: id, ...data },
    update: data,
  });
}
