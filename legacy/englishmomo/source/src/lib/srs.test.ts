import { Rating, State, createEmptyCard } from "ts-fsrs";
import { describe, expect, it } from "vitest";
import {
  SLOW_ANSWER_MS,
  cardToData,
  deterministicScheduler as sched,
  displayLevel,
  gradeFromAnswer,
  rowToCard,
  scheduleReview,
} from "./srs";

const now = new Date("2026-01-01T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

describe("gradeFromAnswer", () => {
  it("sai: Again", () => {
    expect(gradeFromAnswer(false, 1000)).toBe(Rating.Again);
  });
  it("đúng nhưng chậm: Hard", () => {
    expect(gradeFromAnswer(true, SLOW_ANSWER_MS + 1)).toBe(Rating.Hard);
  });
  it("đúng nhanh hoặc không đo thời gian: Good", () => {
    expect(gradeFromAnswer(true, 2000)).toBe(Rating.Good);
    expect(gradeFromAnswer(true)).toBe(Rating.Good);
  });
});

describe("displayLevel", () => {
  const lv = (state: State, stability: number) => displayLevel({ state, stability });
  it("thẻ chưa vào Review luôn là level 1", () => {
    expect(lv(State.New, 50)).toBe(1);
    expect(lv(State.Learning, 50)).toBe(1);
    expect(lv(State.Relearning, 50)).toBe(1);
  });
  it("theo ngưỡng stability", () => {
    expect(lv(State.Review, 0.5)).toBe(1);
    expect(lv(State.Review, 1)).toBe(2);
    expect(lv(State.Review, 2.9)).toBe(2);
    expect(lv(State.Review, 3)).toBe(3);
    expect(lv(State.Review, 7)).toBe(4);
    expect(lv(State.Review, 20.9)).toBe(4);
    expect(lv(State.Review, 21)).toBe(5);
  });
});

describe("scheduleReview", () => {
  it("từ mới + Good: đến hạn trong cùng ngày", () => {
    const d = scheduleReview(null, Rating.Good, now, sched);
    expect(d.state).toBe(State.Learning);
    expect(d.nextReviewAt.getTime() - now.getTime()).toBeLessThan(DAY_MS);
    expect(d.level).toBe(1);
  });

  it("Easy hẹn xa hơn Good", () => {
    const good = scheduleReview(null, Rating.Good, now, sched);
    const easy = scheduleReview(null, Rating.Easy, now, sched);
    expect(easy.nextReviewAt.getTime()).toBeGreaterThan(good.nextReviewAt.getTime());
  });

  it("Again trên thẻ Review: tăng lapses, sang Relearning", () => {
    const review = {
      ...cardToData({ ...createEmptyCard(now), state: State.Review, stability: 10, difficulty: 5, reps: 3, scheduled_days: 10, last_review: now }),
    };
    const later = new Date(now.getTime() + 10 * DAY_MS);
    const d = scheduleReview(review, Rating.Again, later, sched);
    expect(d.lapses).toBe(1);
    expect(d.state).toBe(State.Relearning);
  });

  it("row <-> card round-trip", () => {
    const d = scheduleReview(null, Rating.Good, now, sched);
    const card = rowToCard(d);
    expect(cardToData(card)).toEqual(d);
  });
});
