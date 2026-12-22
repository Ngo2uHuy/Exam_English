import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

const TOP = 20;
const MEDALS = ["🥇", "🥈", "🥉"];

export default async function RankPage() {
  const me = await requireUserId();
  const top = await prisma.userWord.groupBy({
    by: ["userId"],
    _count: { _all: true },
    orderBy: { _count: { userId: "desc" } },
    take: TOP,
  });
  const users = await prisma.user.findMany({
    where: { id: { in: top.map((t) => t.userId) } },
    select: { id: true, name: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));

  return (
    <div>
      <h1 className="mb-6 text-center text-2xl font-extrabold uppercase">Xếp hạng</h1>
      {top.length === 0 ? (
        <p className="py-10 text-center font-semibold text-gray-500">Chưa có ai học từ nào.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {top.map((t, i) => {
            const u = byId.get(t.userId);
            const name = u?.name.trim() || u?.email.split("@")[0] || "Ẩn danh";
            const mine = t.userId === me;
            return (
              <li
                key={t.userId}
                className={`flex items-center gap-3 rounded-2xl p-3 ${
                  mine ? "bg-brand shadow-[0_4px_0_#e0b000]" : "bg-[#F1F1F1] shadow-[0_3px_0_#dcdcdc]"
                }`}
              >
                <span className="w-9 text-center text-lg font-extrabold">{MEDALS[i] ?? i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-extrabold">
                  {name}
                  {mine && " (bạn)"}
                </span>
                <span className="font-bold">{t._count._all} từ</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
