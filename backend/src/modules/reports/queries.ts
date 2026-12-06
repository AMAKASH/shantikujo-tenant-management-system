import { Prisma } from "@prisma/client";
import { addMonths, periodEnd, periodStart, today } from "../../lib/dates.js";
import { prisma } from "../../lib/prisma.js";
import { byApartmentThenName } from "../../lib/sort.js";

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * How an invoice's payments are attributed to its lines (for reports only; payments themselves are
 * allocated to whole invoices). Paid money settles RENT first, then ELECTRICITY, then SERVICE_CHARGE,
 * then everything else. Negative lines (discounts, negative rounding) count as already settled: their
 * size is added to the money available for the positive lines, so per-line due always sums to the
 * invoice balance. Yields one row per line: invoiceId, type, amount, paid, due.
 */
function lineAllocation(invoiceWhere: Prisma.Sql) {
  return Prisma.sql`
    SELECT x."invoiceId", x."type", x."amount",
      CASE WHEN x."amount" <= 0 THEN x."amount"
        ELSE GREATEST(0, LEAST(x."amount", x.avail - (x.cum - x."amount"))) END AS paid,
      CASE WHEN x."amount" <= 0 THEN 0
        ELSE x."amount" - GREATEST(0, LEAST(x."amount", x.avail - (x.cum - x."amount"))) END AS due
    FROM (
      SELECT l."invoiceId", l."type", l."amount",
        i."paidAmount" + SUM(CASE WHEN l."amount" < 0 THEN -l."amount" ELSE 0 END) OVER (PARTITION BY l."invoiceId") AS avail,
        SUM(CASE WHEN l."amount" > 0 THEN l."amount" ELSE 0 END) OVER (
          PARTITION BY l."invoiceId"
          ORDER BY CASE l."type" WHEN 'RENT' THEN 1 WHEN 'ELECTRICITY' THEN 2 WHEN 'SERVICE_CHARGE' THEN 3 ELSE 4 END,
            l."createdAt", l."id"
          ROWS UNBOUNDED PRECEDING
        ) AS cum
      FROM "InvoiceLine" l JOIN "Invoice" i ON i."id" = l."invoiceId"
      WHERE ${invoiceWhere}
    ) x`;
}

/** Billed vs paid per line type for invoices in the given periods (paid attributed by lineAllocation). */
export async function byType(periods: string[]) {
  const rows = await prisma.$queryRaw<{ type: string; billed: number; paid: number }[]>`
    SELECT a."type", COALESCE(SUM(a."amount"),0)::float AS billed, COALESCE(SUM(a.paid),0)::float AS paid
    FROM (${lineAllocation(Prisma.sql`i."status" <> 'VOID' AND i."period" = ANY(${periods})`)}) a
    GROUP BY a."type"`;
  return rows.map((r) => ({ type: r.type, billed: r2(r.billed), paid: r2(r.paid), due: r2(r.billed - r.paid) }));
}

/** Expected (invoiced) and collected (cash received) per month. */
export async function monthlySeries(fromPeriod: string, toPeriod: string) {
  const [billed, received] = await Promise.all([
    prisma.$queryRaw<{ period: string; expected: number; settled: number }[]>`
      SELECT "period", COALESCE(SUM("total"),0)::float AS expected, COALESCE(SUM("paidAmount"),0)::float AS settled
      FROM "Invoice" WHERE "status" <> 'VOID' AND "period" BETWEEN ${fromPeriod} AND ${toPeriod}
      GROUP BY "period"`,
    prisma.$queryRaw<{ period: string; collected: number }[]>`
      SELECT to_char("date", 'YYYY-MM') AS period, COALESCE(SUM("amount"),0)::float AS collected
      FROM "Payment" WHERE "date" BETWEEN ${periodStart(fromPeriod)} AND ${periodEnd(toPeriod)}
      GROUP BY 1`,
  ]);
  const out: { period: string; expected: number; collected: number; settled: number }[] = [];
  for (let p = fromPeriod; p <= toPeriod; p = addMonths(p, 1)) {
    const b = billed.find((x) => x.period === p);
    const c = received.find((x) => x.period === p);
    out.push({ period: p, expected: r2(b?.expected ?? 0), settled: r2(b?.settled ?? 0), collected: r2(c?.collected ?? 0) });
  }
  return out;
}

/** Outstanding dues per tenant with type split and aging buckets. */
export async function duesByTenant() {
  const now = today();
  const rows = await prisma.$queryRaw<
    {
      tenantId: string;
      fullName: string;
      phone: string;
      apartment: string | null;
      oldestPeriod: string;
      oldestDue: Date;
      invoices: number;
      rent: number;
      service: number;
      electricity: number;
      other: number;
      total: number;
      current: number;
      d30: number;
      d60: number;
      d90: number;
      d90plus: number;
    }[]
  >`
    WITH open AS (
      SELECT i.*, (i."total" - i."paidAmount") AS bal,
        (${now}::date - i."dueDate") AS late
      FROM "Invoice" i WHERE i."status" IN ('UNPAID','PARTIAL')
    ),
    lines AS (
      SELECT o."tenantId",
        SUM(CASE WHEN a."type" = 'RENT' THEN a.due ELSE 0 END) AS rent,
        SUM(CASE WHEN a."type" = 'SERVICE_CHARGE' THEN a.due ELSE 0 END) AS service,
        SUM(CASE WHEN a."type" = 'ELECTRICITY' THEN a.due ELSE 0 END) AS electricity,
        SUM(CASE WHEN a."type" NOT IN ('RENT','SERVICE_CHARGE','ELECTRICITY') THEN a.due ELSE 0 END) AS other
      FROM open o JOIN (${lineAllocation(Prisma.sql`i."status" IN ('UNPAID','PARTIAL')`)}) a ON a."invoiceId" = o."id"
      GROUP BY o."tenantId"
    ),
    agg AS (
      SELECT "tenantId", MIN("period") AS "oldestPeriod", MIN("dueDate") AS "oldestDue", COUNT(*)::int AS invoices,
        SUM(bal) AS total,
        SUM(CASE WHEN late <= 0 THEN bal ELSE 0 END) AS current,
        SUM(CASE WHEN late BETWEEN 1 AND 30 THEN bal ELSE 0 END) AS d30,
        SUM(CASE WHEN late BETWEEN 31 AND 60 THEN bal ELSE 0 END) AS d60,
        SUM(CASE WHEN late BETWEEN 61 AND 90 THEN bal ELSE 0 END) AS d90,
        SUM(CASE WHEN late > 90 THEN bal ELSE 0 END) AS d90plus
      FROM open GROUP BY "tenantId"
    )
    SELECT a."tenantId", t."fullName", t."phone",
      (SELECT ap."number" FROM "Lease" le JOIN "Apartment" ap ON ap."id" = le."apartmentId"
        WHERE le."tenantId" = a."tenantId" ORDER BY (le."status" = 'ENDED'), le."startDate" DESC LIMIT 1) AS apartment,
      a."oldestPeriod", a."oldestDue", a.invoices,
      COALESCE(l.rent,0)::float AS rent, COALESCE(l.service,0)::float AS service,
      COALESCE(l.electricity,0)::float AS electricity, COALESCE(l.other,0)::float AS other,
      a.total::float AS total, a.current::float AS current, a.d30::float AS d30, a.d60::float AS d60,
      a.d90::float AS d90, a.d90plus::float AS d90plus
    FROM agg a JOIN "Tenant" t ON t."id" = a."tenantId"
    LEFT JOIN lines l ON l."tenantId" = a."tenantId"
    WHERE a.total > 0
    ORDER BY a.total DESC`;

  return rows.map((r) => ({
    ...r,
    rent: r2(r.rent),
    service: r2(r.service),
    electricity: r2(r.electricity),
    other: r2(r.other),
    total: r2(r.total),
    current: r2(r.current),
    d30: r2(r.d30),
    d60: r2(r.d60),
    d90: r2(r.d90),
    d90plus: r2(r.d90plus),
    overdue: r2(r.total - r.current),
  }));
}

/** Per-apartment breakdown for one period. */
export async function periodRows(period: string) {
  const invoices = await prisma.invoice.findMany({
    where: { period, status: { not: "VOID" } },
    include: {
      lines: true,
      tenant: { select: { id: true, fullName: true } },
      lease: { select: { apartment: { select: { id: true, number: true } } } },
    },
    orderBy: { lease: { apartment: { number: "asc" } } },
  });
  const t = (lines: { type: string; amount: Prisma.Decimal }[], ...types: string[]) =>
    r2(lines.filter((l) => types.includes(l.type)).reduce((a, l) => a + Number(l.amount), 0));
  const rows = invoices.map((i) => ({
    invoiceId: i.id,
    number: i.number,
    apartment: i.lease.apartment,
    tenant: i.tenant,
    rent: t(i.lines, "RENT"),
    serviceCharge: t(i.lines, "SERVICE_CHARGE"),
    electricity: t(i.lines, "ELECTRICITY"),
    other: t(i.lines, "WATER", "GAS", "OTHER", "DISCOUNT", "ROUNDING"),
    total: Number(i.total),
    paid: Number(i.paidAmount),
    balance: r2(Number(i.total) - Number(i.paidAmount)),
    status: (i.status === "UNPAID" || i.status === "PARTIAL") && i.dueDate < today() ? "OVERDUE" : i.status,
  }));
  return rows.sort(byApartmentThenName((r) => r.apartment.number, (r) => r.tenant.fullName));
}
