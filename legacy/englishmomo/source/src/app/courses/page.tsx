import Link from "next/link";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

export default async function CoursesPage() {
  await requireUserId();
  const courses = await prisma.course.findMany({ orderBy: { order: "asc" } });

  return (
    <div>
      <h1 className="text-center text-2xl font-extrabold uppercase">Danh sách khóa học</h1>
      <p className="mb-10 text-center font-semibold text-gray-500">Lộ trình gợi ý cho bạn</p>
      <ul className="flex flex-col gap-8">
        {courses.map((c, i) => {
          const active = i === 0;
          return (
            <li key={c.id} className="relative">
              {active && (
                <span className="absolute -top-4 left-6 z-10 rounded-xl bg-white px-3 py-1 text-sm font-extrabold text-brand shadow-[0_2px_0_#e5e5e5]">
                  START!
                  <span className="absolute -bottom-1.5 left-5 h-3 w-3 rotate-45 bg-white" />
                </span>
              )}
              <Link
                href={`/courses/${c.slug}`}
                className={`block rounded-3xl p-5 transition-transform active:translate-y-0.5 ${
                  active ? "bg-brand shadow-[0_5px_0_#e0b000]" : "bg-[#F2F2F2] shadow-[0_5px_0_#dcdcdc]"
                }`}
              >
                <h2 className="mb-3 text-lg font-extrabold uppercase">{c.title}</h2>
                <p className="flex gap-2 font-semibold">
                  <span>🎯</span>
                  <span>{c.goal}</span>
                </p>
                <p className="mt-1 flex gap-2 font-semibold">
                  <span>🎓</span>
                  <span>{c.description}</span>
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
