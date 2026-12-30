"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, destroySession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export interface AuthState {
  error?: string;
}

// Trường `email` nhận cả tên đăng nhập đơn giản (vd: admin), không bắt buộc định dạng email.
const usernameSchema = z.string().trim().toLowerCase().min(1, "Vui lòng nhập tên đăng nhập").max(100);

const loginSchema = z.object({
  email: usernameSchema,
  password: z.string().min(1, "Vui lòng nhập mật khẩu"),
});

const registerSchema = z.object({
  name: z.string().trim().min(1, "Vui lòng nhập tên").max(60),
  email: usernameSchema,
  password: z.string().min(3, "Mật khẩu tối thiểu 3 ký tự").max(100),
});

export async function login(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const ok = user && (await bcrypt.compare(parsed.data.password, user.passwordHash));
  if (!user || !ok) return { error: "Tên đăng nhập hoặc mật khẩu không đúng" };

  await createSession(user.id);
  redirect("/courses");
}

export async function register(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = registerSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, email, password } = parsed.data;

  if (await prisma.user.findUnique({ where: { email } })) {
    return { error: "Tên đăng nhập này đã được đăng ký" };
  }
  const user = await prisma.user.create({
    data: { name, email, passwordHash: await bcrypt.hash(password, 10) },
  });

  await createSession(user.id);
  redirect("/courses");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
