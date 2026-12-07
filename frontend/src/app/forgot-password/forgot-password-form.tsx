"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { apiFetch, errorMessage } from "@/lib/api.client";

const RESEND_AFTER = 60;

/** Two steps: email → code from the office phone + new password. Success signs in. */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ sentTo: string; expiresInMinutes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [wait, setWait] = useState(0);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function requestCode() {
    setLoading(true);
    setError(null);
    try {
      setSent(await apiFetch<{ sentTo: string; expiresInMinutes: number }>("/auth/recovery/request", { method: "POST", json: { email } }));
      setWait(RESEND_AFTER);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function reset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get("newPassword"));
    if (newPassword !== f.get("confirm")) {
      setError("The two passwords don't match.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await apiFetch("/auth/recovery/reset", { method: "POST", json: { email, code: f.get("code"), newPassword } });
      window.location.assign("/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  }

  if (!sent) {
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          requestCode();
        }}
      >
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Admin email" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </Field>
        <Button type="submit" size="lg" loading={loading} className="mt-2 w-full">
          Send code
        </Button>
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={reset}>
      <Alert tone="info">
        If {email} is an admin account, a code was sent to the office phone {sent.sentTo}. It is valid for {sent.expiresInMinutes} minutes.
      </Alert>
      {error && <Alert tone="error">{error}</Alert>}
      <Field label="6-digit code" htmlFor="code">
        <Input
          id="code"
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          placeholder="123456"
          className="tabular text-lg tracking-[0.4em]"
        />
      </Field>
      <Field label="New password" htmlFor="newPassword" hint="At least 8 characters">
        <div className="relative">
          <Input id="newPassword" name="newPassword" type={show ? "text" : "password"} autoComplete="new-password" required minLength={8} className="pr-11" />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted hover:text-ink"
            aria-label={show ? "Hide password" : "Show password"}
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </Field>
      <Field label="Confirm new password" htmlFor="confirm">
        <Input id="confirm" name="confirm" type={show ? "text" : "password"} autoComplete="new-password" required minLength={8} />
      </Field>
      <Button type="submit" size="lg" loading={loading} className="mt-2 w-full">
        Reset password and sign in
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="min-h-11 font-semibold text-muted hover:text-primary" onClick={() => (setSent(null), setError(null))}>
          Change email
        </button>
        <button
          type="button"
          disabled={wait > 0 || loading}
          onClick={requestCode}
          className="min-h-11 font-semibold text-accent disabled:text-muted"
        >
          {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
        </button>
      </div>
    </form>
  );
}
