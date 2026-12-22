import Link from "next/link";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { MAX_LEVEL } from "@/lib/srs";

const LEVEL_COLORS = ["#EF5A5A", "#FFC800", "#5BCDF2", "#3384EC", "#22367F"];
const MAX_BAR_PX = 160;
const MIN_BAR_PX = 14;

export default async function ReviewPage() {
  const userId = await requireUserId();
  const [grouped, dueCount] = await Promise.all([
    prisma.userWord.groupBy({ by: ["level"], where: { userId }, _count: { _all: true } }),
    prisma.userWord.count({ where: { userId, nextReviewAt: { lte: new Date() } } }),
  ]);

  const counts = Array.from({ length: MAX_LEVEL }, (_, i) => {
    return grouped.find((g) => g.level === i + 1)?._count._all ?? 0;
  });
  const max = Math.max(1, ...counts);

  return (
    <div className="flex flex-col items-center">
      <h1 className="mb-6 text-2xl font-extrabold uppercase">Ôn tập</h1>

      <div className="w-full max-w-md">
        <div className="flex h-56 items-end justify-between gap-3 border-b-4 border-gray-300 px-2">
          {counts.map((n, i) => (
            <div key={i} className="flex flex-1 flex-col items-center justify-end">
              <span className="mb-1 whitespace-nowrap text-sm">
                <b>{n}</b> từ
              </span>
              <div
                className="w-full rounded-t-2xl"
                style={{
                  height: Math.max(MIN_BAR_PX, Math.round((n / max) * MAX_BAR_PX)),
                  backgroundColor: LEVEL_COLORS[i],
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex justify-between gap-3 px-2 pt-2">
          {counts.map((_, i) => (
            <span key={i} className="flex-1 text-center font-extrabold text-gray-500">
              {i + 1}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-8 text-lg font-bold">
        Đến giờ ôn tập: <span className="font-extrabold text-orange-500">{dueCount}</span> từ
      </p>
      {dueCount > 0 ? (
        <Link
          href="/review/session"
          className="mt-4 w-full max-w-xs rounded-full bg-gradient-to-b from-[#7be04a] to-[#3fb81f] py-4 text-center text-xl font-extrabold text-white shadow-[0_5px_0_#2f8f17]"
        >
          Ôn tập ngay
        </Link>
      ) : (
        <span className="mt-4 w-full max-w-xs cursor-not-allowed rounded-full bg-gray-200 py-4 text-center text-xl font-extrabold text-gray-400">
          Ôn tập ngay
        </span>
      )}
    </div>
  );
}
