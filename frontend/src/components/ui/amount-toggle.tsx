"use client";

import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { cn, taka } from "@/lib/utils";

/** Tap to switch between an invoice's total and what is still due on it. */
export function AmountToggle({ total, due, className }: { total: number; due: number; className?: string }) {
  const [showDue, setShowDue] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setShowDue((v) => !v)}
      aria-label={showDue ? `Due ${taka(due)}. Show total` : `Total ${taka(total)}. Show due`}
      className={cn(
        "relative z-10 -my-1.5 -mr-2 flex min-h-11 shrink-0 flex-col items-end justify-center rounded-lg px-2 py-1 transition-colors hover:bg-primary-light focus-visible:outline-2 focus-visible:outline-accent",
        className,
      )}
    >
      <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
        <ArrowLeftRight className="size-3" aria-hidden />
        {showDue ? "Due" : "Total"}
      </span>
      <span className={cn("tabular font-bold leading-snug", showDue && "text-danger")}>{taka(showDue ? due : total)}</span>
    </button>
  );
}
