import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { SmsLogEntry } from "@/lib/types";
import { cn, dhakaDay, formatDate } from "@/lib/utils";

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Dhaka" });

/** "7 Dec 2026 · 14:05:09" in Asia/Dhaka. */
export const smsDateTime = (iso: string) => `${formatDate(dhakaDay(iso))} · ${time(iso)}`;

const KIND: Record<SmsLogEntry["kind"], string> = { BILL: "Bill", PAYMENT: "Payment", CUSTOM: "Message", OTP: "Password code" };

function Reference({ m }: { m: SmsLogEntry }) {
  const label = `${KIND[m.kind]}${m.ref ? ` ${m.ref.number}` : ""}`;
  if (m.kind === "BILL" && m.ref) {
    return (
      <Link href={`/billing/invoices/${m.ref.id}`} className="hover:text-accent">
        {label}
      </Link>
    );
  }
  return <>{label}</>;
}

/** One SMS from the audit log: who, when, what kind, status and the exact text. */
export function SmsLogItem({ m, full = false }: { m: SmsLogEntry; full?: boolean }) {
  const testDelivery = m.sentTo && m.sentTo !== m.phone;
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-sm">
          {m.tenant ? (
            <Link href={`/tenants/${m.tenant.id}`} className="font-semibold break-words hover:text-accent">
              {m.tenant.fullName}
            </Link>
          ) : (
            <span className="font-semibold">{m.phone}</span>
          )}
          <p className="text-xs text-muted">
            <time dateTime={m.createdAt}>{smsDateTime(m.createdAt)}</time> · <Reference m={m} />
            {m.tenant && ` · ${m.phone}`}
          </p>
          {full && (testDelivery || m.sentBy) && (
            <p className="text-xs text-muted">
              {testDelivery && <span className="font-semibold text-warning">Delivered to test number {m.sentTo}</span>}
              {testDelivery && m.sentBy && " · "}
              {m.sentBy && `Sent by ${m.sentBy}`}
            </p>
          )}
        </div>
        {m.status === "SENT" ? (
          <Badge tone="success">Sent</Badge>
        ) : (
          <span title={m.error ?? undefined}>
            <Badge tone="danger">Failed</Badge>
          </span>
        )}
      </div>
      <p
        lang="bn"
        className={cn("mt-1.5 text-sm whitespace-pre-line text-ink/80", full ? "rounded-xl bg-canvas px-3 py-2.5 break-words" : "line-clamp-2")}
        title={full ? undefined : m.message}
      >
        {m.message}
      </p>
      {m.status === "FAILED" && m.error && <p className="mt-1 text-xs font-medium text-danger">{m.error}</p>}
    </li>
  );
}
