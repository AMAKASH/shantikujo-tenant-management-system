"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Field, Input, Select } from "@/components/ui/field";

/** Status and date-range filters for the SMS log, kept in the URL (?status=&from=&to=). */
export function SmsLogFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  function set(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    router.replace(`${pathname}?${next}`, { scroll: false });
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Field label="Status" htmlFor="log-status" className="col-span-2 sm:col-span-1">
        <Select id="log-status" value={params.get("status") ?? ""} onChange={(e) => set("status", e.target.value)}>
          <option value="">Sent and failed</option>
          <option value="SENT">Sent</option>
          <option value="FAILED">Failed</option>
        </Select>
      </Field>
      <Field label="From" htmlFor="log-from">
        <Input id="log-from" type="date" value={params.get("from") ?? ""} max={params.get("to") ?? undefined} onChange={(e) => set("from", e.target.value)} />
      </Field>
      <Field label="To" htmlFor="log-to">
        <Input id="log-to" type="date" value={params.get("to") ?? ""} min={params.get("from") ?? undefined} onChange={(e) => set("to", e.target.value)} />
      </Field>
    </div>
  );
}
