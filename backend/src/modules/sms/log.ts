import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

/**
 * The full SMS audit log: every SMS attempt the platform made, newest first. Bill SMS are stored in
 * InvoiceNotification, payment and hand-written SMS in SmsMessage; this reads both as one list.
 * Rows are never edited or deleted by the app.
 */
export type SmsLogKind = "BILL" | "PAYMENT" | "CUSTOM" | "OTP";

export interface SmsLogFilter {
  kind?: SmsLogKind;
  status?: "SENT" | "FAILED";
  /** Inclusive Asia/Dhaka calendar days, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** Matches tenant name, phone, delivery number or message text. */
  q?: string;
}

export interface SmsLogRow {
  id: string;
  kind: SmsLogKind;
  createdAt: string;
  /** The recipient's number (normalised when valid, otherwise as stored or typed). */
  phone: string;
  /** The number the gateway was asked to deliver to (the test number outside production; empty if not sent). */
  sentTo: string;
  message: string;
  status: "SENT" | "FAILED";
  error: string | null;
  providerCode: string | null;
  tenant: { id: string; fullName: string } | null;
  /** The invoice (bill SMS) or payment (payment SMS) it was about. */
  ref: { id: string; number: string } | null;
  sentBy: string | null;
}

type Raw = {
  id: string;
  kind: SmsLogKind;
  createdAt: Date;
  phone: string;
  sentTo: string;
  message: string;
  status: "SENT" | "FAILED";
  error: string | null;
  providerCode: string | null;
  tenantId: string | null;
  tenantName: string | null;
  refId: string | null;
  refNumber: string | null;
  sentBy: string | null;
};

// createdAt is stored as UTC without a time zone; convert Dhaka day boundaries to UTC timestamps.
const dhakaStart = (day: string) => Prisma.sql`((${day}::date)::timestamp AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'UTC'`;

export async function smsLog(filter: SmsLogFilter, page: { limit: number; offset: number }) {
  const where: Prisma.Sql[] = [];
  if (filter.kind) where.push(Prisma.sql`x."kind" = ${filter.kind}`);
  if (filter.status) where.push(Prisma.sql`x."status" = ${filter.status}`);
  if (filter.from) where.push(Prisma.sql`x."createdAt" >= ${dhakaStart(filter.from)}`);
  if (filter.to) where.push(Prisma.sql`x."createdAt" < ${dhakaStart(filter.to)} + interval '1 day'`);
  if (filter.q) {
    const like = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      Prisma.sql`(x."tenantName" ILIKE ${like} OR x."phone" ILIKE ${like} OR x."sentTo" ILIKE ${like} OR x."message" ILIKE ${like} OR x."refNumber" ILIKE ${like})`,
    );
  }

  const filtered = where.length ? Prisma.sql`WHERE ${Prisma.join(where, " AND ")}` : Prisma.empty;

  const [rows, [count]] = await Promise.all([
    prisma.$queryRaw<Raw[]>`
      SELECT x.* FROM ${SOURCE} ${filtered}
      ORDER BY x."createdAt" DESC, x."id" DESC
      LIMIT ${page.limit} OFFSET ${page.offset}`,
    prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM ${SOURCE} ${filtered}`,
  ]);

  const items: SmsLogRow[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    createdAt: r.createdAt.toISOString(),
    phone: r.phone,
    sentTo: r.sentTo,
    message: r.message,
    status: r.status,
    error: r.error,
    providerCode: r.providerCode,
    tenant: r.tenantId ? { id: r.tenantId, fullName: r.tenantName ?? "" } : null,
    ref: r.refId ? { id: r.refId, number: r.refNumber ?? "" } : null,
    sentBy: r.sentBy,
  }));
  return { items, total: Number(count.n) };
}

/** Both log tables as one relation "x" with the same columns. */
const SOURCE = Prisma.sql`(
  SELECT n."id", 'BILL' AS "kind", n."createdAt", n."phone", n."sentTo", n."message", n."status"::text AS "status",
    n."error", n."providerCode", t."id" AS "tenantId", t."fullName" AS "tenantName",
    i."id" AS "refId", i."number" AS "refNumber", u."name" AS "sentBy"
  FROM "InvoiceNotification" n
  LEFT JOIN "Tenant" t ON t."id" = n."tenantId"
  LEFT JOIN "Invoice" i ON i."id" = n."invoiceId"
  LEFT JOIN "User" u ON u."id" = n."sentById"
  UNION ALL
  SELECT m."id", m."kind"::text, m."createdAt", m."phone", m."sentTo", m."message", m."status"::text,
    m."error", m."providerCode", t."id", t."fullName", p."id", p."number", u."name"
  FROM "SmsMessage" m
  LEFT JOIN "Tenant" t ON t."id" = m."tenantId"
  LEFT JOIN "Payment" p ON p."id" = m."paymentId"
  LEFT JOIN "User" u ON u."id" = m."sentById"
) x`;

/** "2026-12-07 14:05:09" in Asia/Dhaka. */
export const dhakaDateTime = (iso: string) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Dhaka", hour12: false });

export const SMS_KIND_LABEL: Record<SmsLogKind, string> = { BILL: "Bill", PAYMENT: "Payment", CUSTOM: "Message", OTP: "Password code" };
