import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { isProd } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { body, query } from "../../lib/http.js";
import { prisma } from "../../lib/prisma.js";
import { DEV_SMS_NUMBER, getBalance, normalizeBdPhone, smsConfigured, smsParts } from "../../lib/sms.js";
import { todayISO } from "../../lib/dates.js";
import { getSettings } from "../../lib/settings.js";
import { addTableSheet, newWorkbook } from "../reports/excel.js";
import { dhakaDateTime, SMS_KIND_LABEL, smsLog } from "./log.js";
import { renderCustom, sendAndLog, tenantSmsInfo, type Recipient } from "./service.js";

export const smsRouter = Router();

/** Is SMS set up, is the dev override active, and how much credit is left. */
smsRouter.get("/status", async (_req, res) => {
  const configured = smsConfigured();
  res.json({
    configured,
    devOverride: !isProd,
    devNumber: isProd ? null : DEV_SMS_NUMBER,
    balance: configured ? await getBalance() : null,
  });
});

const message = z.string().trim().min(1, "Type a message").max(1000);

/** The message as one recipient would get it: a tenant (variables filled) or a typed-in number (variables removed). */
smsRouter.post("/preview", async (req, res) => {
  const data = body(req, z.object({ message, tenantId: z.string().min(1).nullish() }));
  const info = data.tenantId ? (await tenantSmsInfo([data.tenantId])).get(data.tenantId) : undefined;
  const text = renderCustom(data.message, info ?? { name: null, apartment: null, due: null });
  res.json({ message: text, characters: [...text].length, parts: smsParts(text) });
});

const sendSchema = z
  .object({
    message,
    tenantIds: z.array(z.string().min(1)).max(200).default([]),
    numbers: z.array(z.string().trim().min(1).max(40)).max(200).default([]),
  })
  .refine((d) => d.tenantIds.length + d.numbers.length > 0, "Choose at least one recipient")
  .refine((d) => d.tenantIds.length + d.numbers.length <= 200, "Send to at most 200 recipients at a time");

smsRouter.post("/send", async (req, res) => {
  const data = body(req, sendSchema);
  if (!smsConfigured()) {
    res.status(503).json({ error: "SMS is not configured. Add SMS_API_KEY and SMS_SENDER_ID to the API environment." });
    return;
  }

  const info = await tenantSmsInfo([...new Set(data.tenantIds)]);
  const recipients: Recipient[] = [];
  const seen = new Set<string>();
  const skipped: { phone: string; tenantId: string | null; name: string | null; status: "SKIPPED"; error: string }[] = [];
  const dedupe = (phone: string) => {
    const key = normalizeBdPhone(phone) ?? phone;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };

  for (const id of new Set(data.tenantIds)) {
    const t = info.get(id);
    if (!t) {
      skipped.push({ phone: "", tenantId: id, name: null, status: "SKIPPED", error: "Tenant not found" });
      continue;
    }
    if (!dedupe(t.phone)) {
      skipped.push({ phone: t.phone, tenantId: t.id, name: t.name, status: "SKIPPED", error: "Duplicate number" });
      continue;
    }
    recipients.push({ tenantId: t.id, name: t.name, apartment: t.apartment, phone: t.phone, message: renderCustom(data.message, t) });
  }
  for (const n of data.numbers) {
    if (!dedupe(n)) {
      skipped.push({ phone: n, tenantId: null, name: null, status: "SKIPPED", error: "Duplicate number" });
      continue;
    }
    recipients.push({ tenantId: null, name: null, apartment: null, phone: n, message: renderCustom(data.message, { name: null, apartment: null, due: null }) });
  }

  const batchId = randomUUID();
  const r = await sendAndLog("CUSTOM", recipients, req.user?.id, batchId);
  const results = [...r.results, ...skipped];
  const summary = { sent: r.sent, failed: r.failed, skipped: skipped.length };
  await audit(req.user?.id, "send", "SmsMessage", batchId, { ...summary, tenantIds: data.tenantIds, numbers: data.numbers.length, devOverride: !isProd });
  res.json({ ...summary, devOverride: !isProd, devNumber: isProd ? null : DEV_SMS_NUMBER, gatewayError: r.gatewayError, results });
});

const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const logFilter = z.object({
  kind: z.enum(["BILL", "PAYMENT", "CUSTOM", "OTP"]).optional(),
  status: z.enum(["SENT", "FAILED"]).optional(),
  from: dayParam.optional(),
  to: dayParam.optional(),
  q: z.string().trim().max(100).optional(),
});

/** The SMS audit log (bill, payment and hand-written SMS), newest first. */
smsRouter.get("/log", async (req, res) => {
  const { limit, page, ...filter } = query(
    req,
    logFilter.extend({
      limit: z.coerce.number().int().min(1).max(200).default(50),
      page: z.coerce.number().int().min(1).default(1),
    }),
  );
  res.json(await smsLog({ ...filter, q: filter.q || undefined }, { limit, offset: (page - 1) * limit }));
});

/** The same log as a formatted .xlsx (up to 20,000 rows). */
smsRouter.get("/log/export", async (req, res) => {
  const filter = query(req, logFilter);
  const { items } = await smsLog({ ...filter, q: filter.q || undefined }, { limit: 20_000, offset: 0 });
  const settings = await getSettings();
  const range = filter.from || filter.to ? `${filter.from ?? "start"} to ${filter.to ?? todayISO()}` : "all dates";
  const wb = newWorkbook();
  addTableSheet(wb, {
    name: "SMS log",
    title: `${settings.propertyName}: SMS log`,
    subtitle: `${range} · times in Asia/Dhaka · ${items.length} SMS · Generated ${todayISO()}`,
    rows: items,
    columns: [
      { header: "Date & time", width: 20, value: (m) => dhakaDateTime(m.createdAt) },
      { header: "Type", width: 10, value: (m) => SMS_KIND_LABEL[m.kind] },
      { header: "Reference", width: 16, value: (m) => m.ref?.number ?? "" },
      { header: "Tenant", width: 24, value: (m) => m.tenant?.fullName ?? "" },
      { header: "Recipient", width: 15, value: (m) => m.phone },
      { header: "Delivered to", width: 15, value: (m) => m.sentTo },
      { header: "Status", width: 9, value: (m) => (m.status === "SENT" ? "Sent" : "Failed") },
      { header: "Error", width: 28, value: (m) => m.error ?? "" },
      { header: "Message", width: 70, value: (m) => m.message },
      { header: "Sent by", width: 16, value: (m) => m.sentBy ?? "" },
      { header: "Provider code", width: 13, value: (m) => m.providerCode ?? "" },
    ],
  });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="stms-sms-log-${todayISO()}.xlsx"`);
  res.setHeader("Cache-Control", "no-store");
  await wb.xlsx.write(res);
  res.end();
});
