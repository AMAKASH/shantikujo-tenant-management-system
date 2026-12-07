import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FileSpreadsheet, MessageSquare } from "lucide-react";
import { SmsLogFilters } from "@/components/forms/sms-log-filters";
import { SmsLogItem } from "@/components/sms-log-item";
import { buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { SearchBox } from "@/components/ui/search-box";
import { FilterTabs } from "@/components/ui/tabs";
import { api } from "@/lib/api.server";
import type { SmsLogEntry } from "@/lib/types";
import { number } from "@/lib/utils";

export const metadata: Metadata = { title: "SMS log" };

const PAGE_SIZE = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ["BILL", "PAYMENT", "CUSTOM", "OTP"] as const;

type Search = { kind?: string; status?: string; from?: string; to?: string; q?: string; page?: string };

export default async function SmsLogPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const filter: Record<string, string> = {};
  if (sp.kind && (KINDS as readonly string[]).includes(sp.kind)) filter.kind = sp.kind;
  if (sp.status === "SENT" || sp.status === "FAILED") filter.status = sp.status;
  if (sp.from && DAY.test(sp.from)) filter.from = sp.from;
  if (sp.to && DAY.test(sp.to)) filter.to = sp.to;
  if (sp.q?.trim()) filter.q = sp.q.trim();
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);

  const { items, total } = await api<{ items: SmsLogEntry[]; total: number }>(
    `/sms/log?${new URLSearchParams({ ...filter, limit: String(PAGE_SIZE), page: String(page) })}`,
  );
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (changes: Record<string, string | undefined>) => {
    const qs = new URLSearchParams({ ...filter, page: String(page) });
    for (const [k, v] of Object.entries(changes)) {
      if (v) qs.set(k, v);
      else qs.delete(k);
    }
    if (qs.get("page") === "1") qs.delete("page");
    return `/sms/log${qs.size ? `?${qs}` : ""}`;
  };
  const kind = filter.kind ?? "ALL";

  return (
    <>
      <PageHeader
        title="SMS log"
        description="Every SMS the platform has sent or tried to send: recipient, exact text and time (Asia/Dhaka). Entries are never edited or deleted."
        back={{ href: "/sms", label: "SMS" }}
        actions={
          <a
            href={`/api/sms/log/export?${new URLSearchParams(filter)}`}
            download
            className={buttonClass("outline", "sm")}
            title="Download the filtered log as an Excel workbook"
          >
            <FileSpreadsheet className="size-4" aria-hidden /> Excel
          </a>
        }
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <FilterTabs
            active={kind}
            items={[
              { value: "ALL", label: "All", href: href({ kind: undefined, page: undefined }) },
              { value: "BILL", label: "Bills", href: href({ kind: "BILL", page: undefined }) },
              { value: "PAYMENT", label: "Payments", href: href({ kind: "PAYMENT", page: undefined }) },
              { value: "CUSTOM", label: "Messages", href: href({ kind: "CUSTOM", page: undefined }) },
              { value: "OTP", label: "Password codes", href: href({ kind: "OTP", page: undefined }) },
            ]}
          />
          <SearchBox placeholder="Search name, number, text, INV/RCT…" className="sm:w-80" />
        </div>
        <SmsLogFilters />
      </div>

      <Card className="mt-4 overflow-hidden">
        <p className="px-4 pt-4 text-sm text-muted sm:px-5">
          {number(total)} SMS{total > PAGE_SIZE && ` · page ${page} of ${pages}`}
        </p>
        {items.length === 0 ? (
          <EmptyState icon={MessageSquare} title={total ? "No SMS on this page" : "No SMS match"}>
            {total ? <Link href={href({ page: undefined })} className="font-semibold text-accent">Go to the first page</Link> : "Try other filters."}
          </EmptyState>
        ) : (
          <ul className="mt-3 divide-y divide-line border-t border-line">
            {items.map((m) => (
              <SmsLogItem key={`${m.kind}-${m.id}`} m={m} full />
            ))}
          </ul>
        )}
        {pages > 1 && (
          <nav className="flex items-center justify-between gap-2 border-t border-line px-4 py-3 sm:px-5" aria-label="Pages">
            {page > 1 ? (
              <Link href={href({ page: String(page - 1) })} className={buttonClass("ghost", "sm")}>
                <ChevronLeft className="size-4" aria-hidden /> Newer
              </Link>
            ) : (
              <span />
            )}
            {page < pages && (
              <Link href={href({ page: String(page + 1) })} className={buttonClass("ghost", "sm")}>
                Older <ChevronRight className="size-4" aria-hidden />
              </Link>
            )}
          </nav>
        )}
      </Card>
    </>
  );
}
