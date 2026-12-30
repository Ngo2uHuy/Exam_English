"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/actions/auth";

const TABS = [
  { href: "/review", icon: "🔁", label: "Ôn tập" },
  { href: "/courses", icon: "📚", label: "Học từ mới" },
  { href: "/notebook", icon: "📒", label: "Sổ tay" },
  { href: "/rank", icon: "🏆", label: "Xếp hạng" },
];

export function HeaderNav({ loggedIn, dueCount }: { loggedIn: boolean; dueCount: number }) {
  const pathname = usePathname();
  if (pathname.startsWith("/learn")) return null;

  return (
    <header className="sticky top-0 z-20 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.08)]">
      <div className="mx-auto flex h-16 w-full max-w-4xl items-stretch">
        <Link
          href={loggedIn ? "/courses" : "/login"}
          className={`items-center px-4 text-xl font-extrabold text-brand ${loggedIn ? "hidden sm:flex" : "flex"}`}
        >
          EnglishMoMo
        </Link>
        {loggedIn && (
          <>
            <nav className="grid flex-1 grid-cols-4">
              {TABS.map((t) => {
                const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
                return (
                  <Link
                    key={t.href}
                    href={t.href}
                    className={`relative flex flex-col items-center justify-center text-xs font-bold ${
                      active ? "bg-[#F0F0F0]" : "hover:bg-gray-50"
                    }`}
                  >
                    <span className="relative text-xl leading-none">
                      {t.icon}
                      {t.href === "/review" && dueCount > 0 && (
                        <span className="absolute -right-3 -top-2 min-w-4 rounded-full bg-[#EF5A5A] px-1 text-center text-[10px] leading-4 text-white">
                          {dueCount}
                        </span>
                      )}
                    </span>
                    <span className="mt-1">{t.label}</span>
                  </Link>
                );
              })}
            </nav>
            <form action={logout} className="flex items-center px-2">
              <button type="submit" aria-label="Đăng xuất" title="Đăng xuất" className="rounded-full px-2 py-2 text-lg hover:bg-gray-100">
                🚪
              </button>
            </form>
          </>
        )}
      </div>
    </header>
  );
}
