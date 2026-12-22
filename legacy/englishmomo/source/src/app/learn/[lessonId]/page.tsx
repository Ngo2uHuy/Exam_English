import Link from "next/link";
import { notFound } from "next/navigation";
import { LearnSession } from "@/components/LearnSession";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withDistractors } from "@/lib/quiz";

export default async function LearnPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const userId = await requireUserId();
  const { lessonId } = await params;
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    include: { course: { select: { slug: true } } },
  });
  if (!lesson) notFound();

  const backHref = `/courses/${lesson.course.slug}`;
  const rows = await prisma.word.findMany({
    where: { lessonId, userWords: { none: { userId } } },
    orderBy: { id: "asc" },
    include: { lesson: { select: { courseId: true } } },
  });

  if (rows.length === 0) {
    const total = await prisma.word.count({ where: { lessonId } });
    return (
      <div className="rounded-3xl bg-[#F2F2F2] p-8 text-center shadow-[0_5px_0_#dcdcdc]">
        <p className="text-5xl">✅</p>
        <h1 className="mt-3 text-xl font-extrabold">{total === 0 ? "Bài học chưa có từ vựng" : "Bạn đã học hết từ trong bài này"}</h1>
        <Link href={backHref} className="mt-5 inline-block rounded-2xl bg-brand px-6 py-3 font-extrabold shadow-[0_4px_0_#e0b000]">
          Quay lại
        </Link>
      </div>
    );
  }

  const words = await withDistractors(rows);
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-white">
      <div className="mx-auto w-full max-w-md px-4">
        <LearnSession words={words} backHref={backHref} />
      </div>
    </div>
  );
}
