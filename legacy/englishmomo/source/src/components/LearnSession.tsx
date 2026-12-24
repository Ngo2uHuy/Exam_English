"use client";

import Link from "next/link";
import { useState } from "react";
import { learnWord, markWordKnown } from "@/app/actions/srs";
import type { QuizWord } from "@/lib/quiz";
import { Flashcard } from "./Flashcard";
import { QuizRunner } from "./QuizRunner";

const BATCH_SIZE = 5;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function TopBar({ backHref, pct }: { backHref: string; pct: number }) {
  return (
    <div className="flex items-center gap-3 py-4">
      <Link href={backHref} aria-label="Thoát" className="text-2xl font-bold text-gray-400">
        ✕
      </Link>
      <div className="relative h-4 flex-1 rounded-full bg-[#EDEDED]">
        <div
          className="h-full rounded-full bg-[#FFC800] transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
        <span
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-xl transition-all duration-500"
          style={{ left: `${Math.max(pct, 3)}%` }}
        >
          🐥
        </span>
      </div>
    </div>
  );
}

export function LearnSession({ words, backHref }: { words: QuizWord[]; backHref: string }) {
  const batches = chunk(words, BATCH_SIZE);
  const [batchIdx, setBatchIdx] = useState(0);
  const [cardIdx, setCardIdx] = useState(0);
  const [phase, setPhase] = useState<"cards" | "quiz" | "done">("cards");
  const [known, setKnown] = useState<Set<string>>(new Set());
  const [flipped, setFlipped] = useState(false);
  const [doneSteps, setDoneSteps] = useState(0); // các nhóm đã xong (mỗi từ = 2 bước: thẻ + quiz)
  const [quizMastered, setQuizMastered] = useState(0);
  const [busy, setBusy] = useState(false);

  const total = words.length * 2;
  const orig = batches[batchIdx] ?? [];
  const batch = orig.filter((w) => !known.has(w.id));

  function finishBatch() {
    setDoneSteps((d) => d + orig.length * 2);
    setQuizMastered(0);
    setFlipped(false);
    setCardIdx(0);
    if (batchIdx + 1 < batches.length) {
      setBatchIdx(batchIdx + 1);
      setPhase("cards");
    } else setPhase("done");
  }

  const current =
    doneSteps +
    (orig.length - batch.length) * 2 +
    (phase === "cards" ? cardIdx : phase === "quiz" ? batch.length + quizMastered : 0);
  const pct = phase === "done" ? 100 : Math.round((current / total) * 100);

  if (phase === "done") {
    return (
      <div className="pt-8">
        <div className="rounded-3xl bg-brand p-8 text-center shadow-[0_5px_0_#e0b000]">
          <p className="text-5xl">🎉</p>
          <h1 className="mt-3 text-2xl font-extrabold">Hoàn thành!</h1>
          <p className="mt-2 font-bold">
            Bạn đã học {words.length} từ mới. Các từ này sẽ xuất hiện trong phần Ôn tập khi đến hạn.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <Link href={backHref} className="rounded-2xl bg-white py-3 font-extrabold">
              Về danh sách bài học
            </Link>
            <Link href="/review" className="rounded-2xl bg-white/60 py-3 font-extrabold">
              Đến trang Ôn tập
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "quiz") {
    return (
      <>
        <TopBar backHref={backHref} pct={pct} />
        <div className="pb-44">
          <QuizRunner
            key={batchIdx}
            words={batch}
            onProgress={setQuizMastered}
            onAnswer={async (w, correct, _first, elapsedMs) => {
              if (correct) await learnWord(w.id, elapsedMs);
            }}
            onFinish={finishBatch}
          />
        </div>
      </>
    );
  }

  const w = batch[cardIdx];

  function goNext(removedKnown: boolean) {
    setFlipped(false);
    // Khi bỏ một từ khỏi nhóm, từ kế tiếp trượt vào đúng vị trí hiện tại.
    const nextIdx = removedKnown ? cardIdx : cardIdx + 1;
    const nextLen = removedKnown ? batch.length - 1 : batch.length;
    if (nextIdx >= nextLen) {
      if (nextLen === 0) finishBatch();
      else {
        setQuizMastered(0);
        setPhase("quiz");
      }
    } else setCardIdx(nextIdx);
  }

  async function handleKnown() {
    if (busy) return;
    setBusy(true);
    try {
      await markWordKnown(w.id);
      setKnown((k) => new Set(k).add(w.id));
      goNext(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar backHref={backHref} pct={pct} />
      <div className="flex flex-col items-center gap-5 pb-10 pt-2">
        <Flashcard key={w.id} word={w} onFlippedOnce={() => setFlipped(true)} />
        <button
          disabled={!flipped}
          onClick={() => goNext(false)}
          className={`w-full max-w-[350px] rounded-full py-4 text-lg font-extrabold text-white transition-colors ${
            flipped ? "bg-[#58CC02] shadow-[0_5px_0_#46a302]" : "bg-gray-300 shadow-[0_5px_0_#b5b5b5]"
          }`}
        >
          Tiếp tục
        </button>
        <button
          onClick={handleKnown}
          disabled={busy}
          className="text-sm font-bold text-gray-500 underline disabled:opacity-50"
        >
          Mình đã thuộc từ này
        </button>
      </div>
    </>
  );
}
