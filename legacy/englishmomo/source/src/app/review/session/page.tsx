import Link from "next/link";
import { ReviewSession } from "@/components/ReviewSession";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withDistractors } from "@/lib/quiz";

const SESSION_LIMIT = 20;

export default async function ReviewSessionPage() {
  const userId = await requireUserId();
  const due = await prisma.userWord.findMany({
    where: { userId, nextReviewAt: { lte: new Date() } },
    orderBy: { nextReviewAt: "asc" },
    take: SESSION_LIMIT,
    include: { word: { include: { lesson: { select: { courseId: true } } } } },
  });

  if (due.length === 0) {
    return (
      <div className="rounded-3xl bg-[#F2F2F2] p-8 text-center shadow-[0_5px_0_#dcdcdc]">
        <p className="text-5xl">🎉</p>
        <h1 className="mt-3 text-xl font-extrabold">Chưa có từ nào đến hạn ôn tập</h1>
        <Link href="/review" className="mt-5 inline-block rounded-2xl bg-brand px-6 py-3 font-extrabold shadow-[0_4px_0_#e0b000]">
          Quay lại
        </Link>
      </div>
    );
  }

  const words = await withDistractors(due.map((d) => ({ ...d.word, level: d.level })));
  return <ReviewSession words={words} />;
}
