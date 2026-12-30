"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthState } from "@/app/actions/auth";

interface Props {
  mode: "login" | "register";
  action: (prev: AuthState, formData: FormData) => Promise<AuthState>;
}

const inputClass =
  "w-full rounded-2xl border-2 border-gray-200 bg-white px-4 py-3 font-semibold outline-none focus:border-brand";

export function AuthForm({ mode, action }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const isLogin = mode === "login";

  return (
    <div className="mx-auto mt-8 max-w-sm rounded-3xl bg-[#F2F2F2] p-6 shadow-[0_4px_0_#dcdcdc]">
      <h1 className="mb-4 text-center text-2xl font-extrabold">{isLogin ? "Đăng nhập" : "Tạo tài khoản"}</h1>
      <form action={formAction} className="flex flex-col gap-3">
        {!isLogin && <input name="name" placeholder="Tên của bạn" required className={inputClass} />}
        <input name="email" placeholder="Tên đăng nhập" required autoComplete="username" autoCapitalize="none" className={inputClass} />
        <input
          name="password"
          type="password"
          placeholder="Mật khẩu"
          required
          autoComplete={isLogin ? "current-password" : "new-password"}
          className={inputClass}
        />
        {state.error && <p className="text-sm font-bold text-[#EF5A5A]">{state.error}</p>}
        <button
          disabled={pending}
          className="rounded-2xl bg-brand py-3 font-extrabold shadow-[0_4px_0_#e0b000] disabled:opacity-60"
        >
          {isLogin ? "Đăng nhập" : "Đăng ký"}
        </button>
      </form>
      <p className="mt-4 text-center text-sm font-semibold text-gray-600">
        {isLogin ? "Chưa có tài khoản? " : "Đã có tài khoản? "}
        <Link href={isLogin ? "/register" : "/login"} className="font-extrabold text-[#e0a000] underline">
          {isLogin ? "Đăng ký" : "Đăng nhập"}
        </Link>
      </p>
    </div>
  );
}
