import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-dvh flex-col justify-center bg-white px-5 py-10 sm:px-10">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-4 grid size-16 place-items-center rounded-2xl bg-primary shadow-lg">
            <LogoMark className="h-9 w-10" inverted />
          </span>
          <p className="text-2xl font-extrabold text-primary">STMS</p>
          <p className="text-sm text-muted">Shantikunjo Tenant Management System</p>
        </div>
        <Link href="/login" className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-muted hover:text-primary">
          <ChevronLeft className="size-4" aria-hidden /> Back to sign in
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">Reset password</h1>
        <p className="mt-1 mb-6 text-[15px] text-muted">We&apos;ll text a 6-digit code to the office phone number.</p>
        <ForgotPasswordForm />
      </div>
    </main>
  );
}
