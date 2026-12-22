"use client";

import { useEffect, useState } from "react";
import type { QuizWord } from "@/lib/quiz";
import { speak } from "@/lib/speech";

const SLOW_RATE = 0.5;

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlighted({ sentence, term }: { sentence: string; term: string }) {
  const parts = sentence.split(new RegExp(`(${escapeRegExp(term)})`, "gi"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <b key={i} className="underline">
            {p}
          </b>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

const roundBtn =
  "flex h-14 w-14 items-center justify-center rounded-full bg-white text-2xl shadow-[0_4px_0_#c9c9c9] active:translate-y-0.5";

/** Dùng `key={word.id}` ở nơi gọi để mỗi thẻ mới bắt đầu ở mặt trước. */
export function Flashcard({
  word,
  onFlippedOnce,
}: {
  word: QuizWord;
  onFlippedOnce: () => void;
}) {
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    speak(word.term);
  }, [word.term]);

  function flip() {
    setFlipped((f) => !f);
    onFlippedOnce();
  }

  return (
    <div className="relative mx-auto w-full max-w-[350px] pt-7">
      <div className="absolute left-1/2 top-0 z-10 flex -translate-x-1/2 gap-4">
        <button type="button" aria-label="Nghe phát âm" className={roundBtn} onClick={() => speak(word.term, 1)}>
          🔊
        </button>
        <button
          type="button"
          aria-label="Nghe phát âm chậm"
          className={roundBtn}
          onClick={() => speak(word.term, SLOW_RATE)}
        >
          🐌
        </button>
      </div>

      <div className="h-[450px] [perspective:1200px]">
        <div
          role="button"
          tabIndex={0}
          onClick={flip}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              flip();
            }
          }}
          className={`relative h-full w-full cursor-pointer transition-transform duration-500 [transform-style:preserve-3d] ${
            flipped ? "[transform:rotateY(180deg)]" : ""
          }`}
        >
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-3xl bg-[#F1F1F1] p-6 pt-12 text-center shadow-[0_8px_24px_rgba(0,0,0,0.15)] [backface-visibility:hidden]">
            {word.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={word.imageUrl} alt="" className="h-60 w-60 rounded-2xl object-cover" />
            )}
            <p className={`font-semibold ${word.imageUrl ? "text-lg" : "text-2xl"}`}>
              <Highlighted sentence={word.exampleEn} term={word.term} />
            </p>
            <span className="absolute bottom-4 right-5 text-2xl">👆</span>
          </div>

          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-3xl bg-[#F1F1F1] p-6 pt-12 text-center shadow-[0_8px_24px_rgba(0,0,0,0.15)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
            <h1 className="break-words text-4xl font-extrabold">{word.term}</h1>
            <p className="font-semibold text-gray-500">{word.ipa}</p>
            <p className="text-xl font-extrabold">
              {word.meaningVi} ({word.partOfSpeech})
            </p>
            <span className="absolute bottom-4 right-5 text-2xl">👆</span>
          </div>
        </div>
      </div>
    </div>
  );
}
