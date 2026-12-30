"use client";

import Link from "next/link";
import { useState } from "react";
import { reviewWord } from "@/app/actions/srs";
import type { QuizWord } from "@/lib/quiz";
import { QuizRunner, type FirstResults } from "./QuizRunner";

export function ReviewSession({ words }: { words: QuizWord[] }) {
  const [result, setResult] = useState<FirstResults | null>(null);

  if (result) {
    const good = Object.values(result).filter(Boolean).length;
    const again = Object.values(result).length - good;
    return (
      <div className="rounded-3xl bg-brand p-8 text-center shadow-[0_5px_0_#e0b000]">
        <p className="text-5xl">🏁</p>
        <h1 className="mt-3 text-2xl font-extrabold">Xong phiên ôn tập!</h1>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white p-4">
            <p className="text-3xl font-extrabold text-green-600">{good}</p>
            <p className="text-sm font-bold">từ nhớ tốt</p>
          </div>
          <div className="rounded-2xl bg-white p-4">
            <p className="text-3xl font-extrabold text-[#EF5A5A]">{again}</p>
            <p className="text-sm font-bold">từ cần ôn lại</p>
          </div>
        </div>
        <Link href="/review" className="mt-6 block rounded-2xl bg-white py-3 font-extrabold">
          Về trang Ôn tập
        </Link>
      </div>
    );
  }

  return (
    <QuizRunner
      words={words}
      onAnswer={async (w, correct, first, elapsedMs) => {
        if (first) await reviewWord(w.id, correct, elapsedMs);
      }}
      onFinish={setResult}
    />
  );
}
