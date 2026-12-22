import Link from "next/link";
import { SpeakButton } from "@/components/SpeakButton";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

const LEVEL_COLORS = ["#EF5A5A", "#FFC800", "#5BCDF2", "#3384EC", "#22367F"];

export default async function NotebookPage({
  searchParams,
}: {
  searchParams: Promise<{ level?: string; q?: string }>;
}) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const level = Number(sp.level);
  const levelFilter = level >= 1 && level <= 5 ? level : undefined;
  const q = (sp.q ?? "").trim();

  const rows = await prisma.userWord.findMany({
    where: {
      userId,
      ...(levelFilter && { level: levelFilter }),
      ...(q && { word: { OR: [{ term: { contains: q } }, { meaningVi: { contains: q } }] } }),
    },
    include: { word: true },
    orderBy: [{ level: "asc" }, { word: { term: "asc" } }],
  });

  const chipHref = (l?: number) => {
    const p = new URLSearchParams();
    if (l) p.set("level", String(l));
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/notebook?${s}` : "/notebook";
  };
  const chip = "rounded-full px-4 py-1.5 text-sm font-extrabold";

  return (
    <div>
      <h1 className="mb-4 text-center text-2xl font-extrabold uppercase">Sổ tay</h1>

      <form className="mb-3 flex gap-2">
        {levelFilter && <input type="hidden" name="level" value={levelFilter} />}
        <input
          name="q"
          defaultValue={q}
          placeholder="Tìm từ..."
          className="min-w-0 flex-1 rounded-2xl border-2 border-gray-200 bg-[#F1F1F1] px-4 py-2 font-semibold outline-none focus:border-brand"
        />
        <button className="rounded-2xl bg-brand px-4 font-extrabold shadow-[0_3px_0_#e0b000]">Tìm</button>
      </form>

      <div className="mb-5 flex flex-wrap gap-2">
        <Link href={chipHref()} className={`${chip} ${!levelFilter ? "bg-brand" : "bg-[#F1F1F1]"}`}>
          Tất cả
        </Link>
        {LEVEL_COLORS.map((c, i) => (
          <Link
            key={i}
            href={chipHref(i + 1)}
            className={`${chip} ${levelFilter === i + 1 ? "text-white" : "bg-[#F1F1F1]"}`}
            style={levelFilter === i + 1 ? { backgroundColor: c } : undefined}
          >
            <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c }} />
            {i + 1}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="py-10 text-center font-semibold text-gray-500">Chưa có từ nào phù hợp.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map(({ id, level: lv, word }) => (
            <li key={id} className="flex items-center gap-3 rounded-2xl bg-[#F1F1F1] p-3 shadow-[0_3px_0_#dcdcdc]">
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full"
                style={{ backgroundColor: LEVEL_COLORS[lv - 1] }}
                title={`Cấp ${lv}`}
              />
              <div className="min-w-0 flex-1">
                <p className="font-extrabold">
                  {word.term} <span className="text-sm font-semibold text-gray-500">{word.ipa}</span>
                </p>
                <p className="text-sm font-semibold text-gray-600">{word.meaningVi}</p>
              </div>
              <SpeakButton text={word.term} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
