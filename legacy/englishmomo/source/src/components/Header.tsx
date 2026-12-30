import { getUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { HeaderNav } from "./HeaderNav";

export async function Header() {
  const userId = await getUserId();
  const dueCount = userId
    ? await prisma.userWord.count({ where: { userId, nextReviewAt: { lte: new Date() } } })
    : 0;

  return <HeaderNav loggedIn={!!userId} dueCount={dueCount} />;
}
