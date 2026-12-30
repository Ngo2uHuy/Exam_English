"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { QuizWord } from "@/lib/quiz";
import { speak } from "@/lib/speech";
import { SpeakButton } from "./SpeakButton";

type QType = "en2vi" | "listen" | "vi2en";

interface Question {
  word: QuizWord;
  type: QType;
  options: string[];
}

export type FirstResults = Record<string, boolean>;

interface Props {
  words: QuizWord[];
  /** Gọi cho mọi lần trả lời; `first` = lần đầu của từ đó trong phiên. */
  onAnswer: (
    word: QuizWord,
    correct: boolean,
    first: boolean,
    elapsedMs: number,
  ) => Promise<void> | void;
  onFinish: (firstResults: FirstResults) => void;
  /** Nếu truyền vào, thanh tiến độ do nơi gọi hiển thị (số từ đã trả lời đúng). */
  onProgress?: (mastered: number) => void;
}

// Tách khỏi component để đo thời gian trong event handler/effect, không phải lúc render.
const nowMs = () => Date.now();

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildQuestion(word: QuizWord): Question {
  // Từ càng nhớ chắc thì càng bị hỏi dạng khó (nghe / gõ) thay vì chọn nghĩa.
  const lv = word.level ?? 1;
  const types: QType[] =
    lv <= 2 ? ["en2vi", "listen"] : lv === 3 ? ["en2vi", "listen", "vi2en"] : ["listen", "vi2en"];
  let type = types[Math.floor(Math.random() * types.length)];
  const pickMeaning = type === "en2vi";
  const options = shuffle([
    pickMeaning ? word.meaningVi : word.term,
    ...word.distractors.map((d) => (pickMeaning ? d.meaningVi : d.term)),
  ]);
  if (type !== "vi2en" && options.length < 2) type = "vi2en";
  return { word, type, options: type === "vi2en" ? [] : options };
}

function useHydrated() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

/** Câu hỏi được tạo ngẫu nhiên nên chỉ render ở client để tránh lệch hydration. */
export function QuizRunner(props: Props) {
  const hydrated = useHydrated();
  if (!hydrated) return <p className="py-10 text-center font-bold text-gray-400">Đang tải...</p>;
  return <QuizRunnerInner {...props} />;
}

function QuizRunnerInner({ words, onAnswer, onFinish, onProgress }: Props) {
  const [queue, setQueue] = useState<QuizWord[]>(words);
  const [question, setQuestion] = useState<Question>(() => buildQuestion(words[0]));
  const [feedback, setFeedback] = useState<{ correct: boolean; given: string } | null>(null);
  const [typed, setTyped] = useState("");
  const [mastered, setMastered] = useState(0);
  const firstResults = useRef<FirstResults>({});
  const shownAt = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    shownAt.current = nowMs();
    if (question.type === "listen") speak(question.word.term);
  }, [question]);

  const { word, type, options } = question;

  function submit(given: string) {
    if (feedback) return;
    const expected = type === "en2vi" ? word.meaningVi : word.term;
    const correct =
      type === "vi2en"
        ? given.trim().toLowerCase() === expected.trim().toLowerCase()
        : given === expected;
    const first = !(word.id in firstResults.current);
    if (first) firstResults.current[word.id] = correct;
    const elapsedMs = nowMs() - shownAt.current;
    chain.current = chain.current.then(() => onAnswer(word, correct, first, elapsedMs)).catch(() => {});
    if (correct) {
      setMastered(mastered + 1);
      onProgress?.(mastered + 1);
    }
    setFeedback({ correct, given });
  }

  async function next() {
    if (!feedback) return;
    const rest = queue.slice(1);
    const nextQueue = feedback.correct ? rest : [...rest, word];
    if (nextQueue.length === 0) {
      await chain.current;
      onFinish(firstResults.current);
      return;
    }
    setQueue(nextQueue);
    setQuestion(buildQuestion(nextQueue[0]));
    setFeedback(null);
    setTyped("");
  }

  const correctAnswer = type === "en2vi" ? word.meaningVi : word.term;

  return (
    <div className="flex flex-col gap-5">
      {!onProgress && (
        <div className="h-3 overflow-hidden rounded-full bg-gray-100">
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${Math.round((mastered / words.length) * 100)}%` }}
          />
        </div>
      )}

      <div className="rounded-3xl bg-[#F2F2F2] p-6 text-center shadow-[0_4px_0_#dcdcdc]">
        {type === "en2vi" && (
          <>
            <p className="mb-2 text-sm font-bold text-gray-500">Chọn nghĩa tiếng Việt</p>
            <p className="text-3xl font-extrabold">{word.term}</p>
            <p className="mt-1 font-semibold text-gray-500">{word.ipa}</p>
          </>
        )}
        {type === "listen" && (
          <>
            <p className="mb-3 text-sm font-bold text-gray-500">Nghe và chọn từ đúng</p>
            <div className="flex justify-center">
              <SpeakButton text={word.term} />
            </div>
          </>
        )}
        {type === "vi2en" && (
          <>
            <p className="mb-2 text-sm font-bold text-gray-500">Gõ từ tiếng Anh</p>
            <p className="text-2xl font-extrabold">{word.meaningVi}</p>
            <p className="mt-1 text-sm font-semibold text-gray-500">({word.partOfSpeech})</p>
          </>
        )}
      </div>

      {type === "vi2en" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(typed);
          }}
          className="flex flex-col gap-3"
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={!!feedback}
            autoFocus
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            placeholder="Nhập từ tiếng Anh"
            className="w-full rounded-2xl border-2 border-gray-200 bg-[#F1F1F1] px-4 py-3 text-lg font-bold outline-none focus:border-brand disabled:bg-gray-50"
          />
          {!feedback && (
            <button
              disabled={typed.trim() === ""}
              className="rounded-2xl bg-brand py-3 font-extrabold shadow-[0_4px_0_#e0b000] disabled:opacity-50"
            >
              Kiểm tra
            </button>
          )}
        </form>
      ) : (
        <div className="grid gap-3">
          {options.map((o) => {
            let style = "border-transparent bg-[#F1F1F1] shadow-[0_5px_0_#d0d0d0]";
            if (feedback) {
              if (o === correctAnswer) style = "border-[#58CC02] bg-[#D7FFB8] shadow-[0_5px_0_#58CC02]";
              else if (o === feedback.given) style = "border-[#EF5A5A] bg-[#FFDFE0] shadow-[0_5px_0_#EF5A5A]";
              else style = "border-transparent bg-[#F1F1F1] opacity-60 shadow-[0_5px_0_#d0d0d0]";
            }
            return (
              <button
                key={o}
                disabled={!!feedback}
                onClick={() => submit(o)}
                className={`rounded-2xl border-2 px-5 py-4 text-left text-lg font-bold ${style}`}
              >
                {o}
              </button>
            );
          })}
        </div>
      )}

      {feedback && (
        <div
          className={`fixed inset-x-0 bottom-0 z-50 p-4 font-bold ${
            feedback.correct ? "bg-[#D7FFB8] text-green-800" : "bg-[#FFDFE0] text-red-700"
          }`}
        >
          <div className="mx-auto max-w-md">
          {feedback.correct ? (
            "Chính xác!"
          ) : (
            <>
              Chưa đúng. Đáp án: <span className="font-extrabold">{correctAnswer}</span>
              <span className="block text-sm font-semibold">Từ này sẽ được hỏi lại ở cuối.</span>
            </>
          )}
          <button
            onClick={next}
            autoFocus
            className={`mt-3 block w-full rounded-full py-3 font-extrabold text-white ${
              feedback.correct ? "bg-[#58CC02] shadow-[0_4px_0_#46a302]" : "bg-[#EF5A5A] shadow-[0_4px_0_#c24444]"
            }`}
          >
            Tiếp tục
          </button>
          </div>
        </div>
      )}
    </div>
  );
}
