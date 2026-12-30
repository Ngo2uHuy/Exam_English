import { createEmptyCard, fsrs, Rating, State, type Card, type FSRS, type Grade } from "ts-fsrs";

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 5;

/** Trả lời đúng nhưng chậm hơn ngưỡng này thì tính là "Khó" (Hard). */
export const SLOW_ANSWER_MS = 10_000;

export const scheduler: FSRS = fsrs({
  request_retention: 0.9,
  enable_fuzz: true,
  enable_short_term: true,
});

/** Bản không fuzz để test kết quả xác định. */
export const deterministicScheduler: FSRS = fsrs({
  request_retention: 0.9,
  enable_fuzz: false,
  enable_short_term: true,
});

export function gradeFromAnswer(correct: boolean, elapsedMs?: number): Grade {
  if (!correct) return Rating.Again;
  if (elapsedMs !== undefined && elapsedMs > SLOW_ANSWER_MS) return Rating.Hard;
  return Rating.Good;
}

/** Cấp hiển thị 1–5 suy ra từ độ bền trí nhớ (stability, đơn vị ngày). */
export function displayLevel(card: Pick<Card, "state" | "stability">): number {
  if (card.state !== State.Review || card.stability < 1) return 1;
  if (card.stability < 3) return 2;
  if (card.stability < 7) return 3;
  if (card.stability < 21) return 4;
  return 5;
}

export interface SrsRow {
  nextReviewAt: Date;
  lastReviewedAt: Date | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: number;
  scheduledDays: number;
  elapsedDays: number;
  learningSteps: number;
}

export function rowToCard(row: SrsRow): Card {
  return {
    due: row.nextReviewAt,
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.elapsedDays,
    scheduled_days: row.scheduledDays,
    learning_steps: row.learningSteps,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state as State,
    last_review: row.lastReviewedAt ?? undefined,
  };
}

export function cardToData(card: Card) {
  return {
    level: displayLevel(card),
    nextReviewAt: card.due,
    lastReviewedAt: card.last_review ?? null,
    stability: card.stability,
    difficulty: card.difficulty,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as number,
    scheduledDays: card.scheduled_days,
    elapsedDays: card.elapsed_days,
    learningSteps: card.learning_steps,
  };
}

/** Dữ liệu Prisma cần ghi sau khi chấm `rating`; chưa có row thì bắt đầu từ thẻ mới. */
export function scheduleReview(
  row: SrsRow | null,
  rating: Grade,
  now: Date = new Date(),
  sched: FSRS = scheduler,
) {
  const card = row ? rowToCard(row) : createEmptyCard(now);
  return cardToData(sched.next(card, now, rating).card);
}
