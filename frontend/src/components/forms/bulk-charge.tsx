"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgePercent } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch, errorMessage } from "@/lib/api.client";
import type { BulkLineResult, Invoice } from "@/lib/types";
import { LINE_LABEL, periodLabel, taka } from "@/lib/utils";

const TYPES = ["DISCOUNT", "WATER", "GAS", "OTHER", "RENT", "SERVICE_CHARGE"] as const;

/** Add one discount or extra charge to many of a month's invoices, with a per-tenant amount. */
export function BulkChargeButton({ invoices, period }: { invoices: Invoice[]; period: string }) {
  const [open, setOpen] = useState(false);
  const eligible = invoices.filter((i) => i.status !== "VOID");
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={eligible.length === 0} title={eligible.length === 0 ? "No invoices this month" : undefined}>
        <BadgePercent className="size-4" aria-hidden /> Charge / discount
      </Button>
      {open && <BulkChargeDialog invoices={eligible} period={period} onClose={() => setOpen(false)} />}
    </>
  );
}

function BulkChargeDialog({ invoices, period, onClose }: { invoices: Invoice[]; period: string; onClose: () => void }) {
  const router = useRouter();
  const [type, setType] = useState<(typeof TYPES)[number]>("DISCOUNT");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  // Per-invoice amounts typed by hand; rows without one follow the default amount.
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(() => new Set(invoices.map((i) => i.id)));
  const [saving, setSaving] = useState(false);

  const rowAmount = (id: string) => overrides[id] ?? amount;
  const chosen = invoices.filter((i) => selected.has(i.id));
  const invalid = chosen.filter((i) => !(Number(rowAmount(i.id)) > 0));
  const total = chosen.reduce((a, i) => a + (Number(rowAmount(i.id)) || 0), 0);
  const isDiscount = type === "DISCOUNT";
  const allSelected = selected.size === invoices.length;
  const paidDiscounted = isDiscount ? chosen.filter((i) => i.paidAmount > 0).length : 0;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (chosen.length === 0 || invalid.length > 0) return;
    setSaving(true);
    try {
      const r = await apiFetch<BulkLineResult>("/invoices/bulk-lines", {
        method: "POST",
        json: { type, description, items: chosen.map((i) => ({ invoiceId: i.id, amount: Number(rowAmount(i.id)) })) },
      });
      toast.success(`${LINE_LABEL[type]} added to ${r.added} invoice${r.added === 1 ? "" : "s"}`);
      router.refresh();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Charge or discount: ${periodLabel(period, true)}`} description="Added as a line on each selected invoice.">
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" htmlFor="bulk-type">
            <Select id="bulk-type" value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {LINE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Default amount" htmlFor="bulk-amount" hint="Change any tenant's amount below">
            <Input
              id="bulk-amount"
              prefix="৳"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Description" htmlFor="bulk-description" required>
          <Input
            id="bulk-description"
            required
            maxLength={200}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isDiscount ? "e.g. Eid discount" : "e.g. Water pump repair"}
          />
        </Field>

        <div className="flex items-center justify-between gap-2 text-sm">
          <p className="font-semibold">
            {selected.size} of {invoices.length} selected
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(allSelected ? new Set() : new Set(invoices.map((i) => i.id)))}>
            {allSelected ? "Clear" : "Select all"}
          </Button>
        </div>

        <ul className="-mx-1 flex max-h-[40dvh] flex-col overflow-y-auto rounded-xl border border-line">
          {invoices.map((i) => {
            const on = selected.has(i.id);
            return (
              <li key={i.id} className={`flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0 ${on ? "bg-primary-light/50" : ""}`}>
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input type="checkbox" checked={on} onChange={() => toggle(i.id)} className="size-5 shrink-0 accent-primary" />
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-light text-xs font-extrabold text-primary">{i.apartment.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-snug font-semibold break-words">{i.tenant.fullName}</span>
                    <span className="tabular block text-xs text-muted">Total {taka(i.total)}</span>
                  </span>
                </label>
                <Input
                  aria-label={`Amount for ${i.tenant.fullName}`}
                  prefix="৳"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  disabled={!on}
                  value={rowAmount(i.id)}
                  onChange={(e) => setOverrides((o) => ({ ...o, [i.id]: e.target.value }))}
                  className="w-28"
                />
              </li>
            );
          })}
        </ul>

        {paidDiscounted > 0 && (
          <Alert tone="info">
            {paidDiscounted} selected invoice{paidDiscounted === 1 ? " has" : "s have"} payments. Money freed by the discount becomes advance credit and is applied to the tenant&apos;s other open bills.
          </Alert>
        )}

        <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center gap-2 border-t border-line bg-white px-5 py-3">
          <p className="tabular w-full text-sm text-muted sm:w-auto sm:flex-1">
            {chosen.length} invoice{chosen.length === 1 ? "" : "s"} ·{" "}
            <span className={`font-bold ${isDiscount ? "text-success" : "text-ink"}`}>
              {isDiscount ? "−" : "+"}
              {taka(total)}
            </span>
          </p>
          <Button type="button" variant="ghost" onClick={onClose} className="flex-1 sm:flex-none">
            Cancel
          </Button>
          <Button
            type="submit"
            loading={saving}
            disabled={chosen.length === 0 || invalid.length > 0 || !description.trim()}
            title={invalid.length ? "Every selected tenant needs an amount above zero" : undefined}
            className="flex-1 sm:flex-none"
          >
            Add {isDiscount ? "discount" : "charge"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
