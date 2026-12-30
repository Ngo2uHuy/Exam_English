import { prisma } from "./db";

export interface Distractor {
  term: string;
  meaningVi: string;
}

export interface QuizWord {
  id: string;
  term: string;
  ipa: string;
  partOfSpeech: string;
  meaningVi: string;
  exampleEn: string;
  exampleVi: string;
  imageUrl: string | null;
  distractors: Distractor[];
  /** Cấp hiển thị 1–5 của từ (chỉ có khi ôn tập), dùng để chọn dạng câu hỏi. */
  level?: number;
}

type BaseWord = Omit<QuizWord, "distractors"> & { lesson: { courseId: string } };

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Gắn 3 đáp án nhiễu cho mỗi từ, lấy từ các từ khác cùng khóa học. */
export async function withDistractors(words: BaseWord[]): Promise<QuizWord[]> {
  const courseIds = [...new Set(words.map((w) => w.lesson.courseId))];
  const pool = await prisma.word.findMany({
    where: { lesson: { courseId: { in: courseIds } } },
    select: { id: true, term: true, meaningVi: true, lesson: { select: { courseId: true } } },
  });

  return words.map(({ lesson, ...w }) => {
    const candidates = pool.filter(
      (p) =>
        p.lesson.courseId === lesson.courseId &&
        p.id !== w.id &&
        p.term !== w.term &&
        p.meaningVi !== w.meaningVi,
    );
    const distractors = shuffle(candidates)
      .slice(0, 3)
      .map((p) => ({ term: p.term, meaningVi: p.meaningVi }));
    return { ...w, distractors };
  });
}
