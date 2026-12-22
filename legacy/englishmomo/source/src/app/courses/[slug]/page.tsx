import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const userId = await requireUserId();
  const { slug } = await params;
  const course = await prisma.course.findUnique({
    where: { slug },
    include: {
      lessons: { orderBy: { order: "asc" }, include: { _count: { select: { words: true } } } },
    },
  });
  if (!course) notFound();

  const learned = await prisma.userWord.findMany({
    where: { userId, word: { lesson: { courseId: course.id } } },
    select: { word: { select: { lessonId: true } } },
  });
  const learnedBy = new Map<string, number>();
  for (const l of learned) learnedBy.set(l.word.lessonId, (learnedBy.get(l.word.lessonId) ?? 0) + 1);

  return (
    <div>
      <Link href="/courses" className="text-sm font-bold text-gray-500">
        ← Khóa học
      </Link>

      <div className="relative mx-4 mb-8 mt-6">
        <div
          className="absolute -left-4 top-3 h-full w-12 bg-[#FF9A00]"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 100%, 0 100%, 25% 50%)" }}
        />
        <div
          className="absolute -right-4 top-3 h-full w-12 bg-[#FF9A00]"
          style={{ clipPath: "polygon(0 0, 100% 0, 75% 50%, 100% 100%, 0 100%)" }}
        />
        <h1 className="relative rounded-2xl bg-[#FFC800] px-4 py-3 text-center text-xl font-extrabold uppercase">
          {course.title}
        </h1>
      </div>

      <ul className="flex flex-col gap-5">
        {course.lessons.map((l) => {
          const done = learnedBy.get(l.id) ?? 0;
          const total = l._count.words;
          return (
            <li key={l.id}>
              <Link
                href={`/learn/${l.id}`}
                className="flex items-center gap-4 rounded-xl bg-gradient-to-r from-[#5EDC00] to-[#22A83A] p-3 shadow-[0_6px_0_#8FD88F] transition-transform active:translate-y-1 active:shadow-[0_2px_0_#8FD88F]"
              >
                <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full border-[3px] border-[#FFC800] bg-white text-5xl">
                  {l.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    l.emoji
                  )}
                </div>
                <div className="min-w-0 flex-1 text-white">
                  <h2 className="text-xl font-extrabold leading-tight sm:text-2xl">{l.title}</h2>
                  <p className="mt-1 text-sm font-semibold">
                    {l.order + 1}.{l.subtitle}
                  </p>
                </div>
                <span className="self-end rounded-full bg-black/15 px-2 py-0.5 text-xs font-bold text-white">
                  {done}/{total}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
