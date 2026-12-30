"use client";

import { speak } from "@/lib/speech";

export function SpeakButton({ text, label = "Nghe phát âm" }: { text: string; label?: string }) {
  return (
    <button
      type="button"
      onClick={() => speak(text)}
      aria-label={label}
      className="flex h-12 w-12 items-center justify-center rounded-full bg-[#5BCDF2] text-2xl shadow-[0_3px_0_#3aa9cf] active:translate-y-0.5"
    >
      🔊
    </button>
  );
}
