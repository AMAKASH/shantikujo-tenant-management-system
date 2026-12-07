import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { createSession, hashPassword, setSessionCookie } from "../../lib/auth.js";
import { body, HttpError } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { getSettings } from "../../lib/settings.js";
import { normalizeBdPhone, smsConfigured } from "../../lib/sms.js";
import { sendAndLog } from "../sms/service.js";

/**
 * Admin password recovery by SMS one-time code, sent to the office phone in Settings (contactPhone).
 * Outside production every SMS goes to the test number (see lib/sms deliveryNumber).
 *
 * - Codes are 6 digits, valid 10 minutes, 5 wrong tries, single use. Only a keyed hash is stored.
 * - Requesting never reveals whether an email belongs to an admin: the reply is the same either way.
 * - SMS cost is bounded per account (cooldown + hourly cap) and in total (hourly cap), independent of IP.
 * - A successful reset revokes every session of that user and signs this browser in.
 */
export const recoveryRouter = Router();

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60_000;
const MAX_PER_USER_PER_HOUR = 5;
const MAX_TOTAL_PER_HOUR = 20;

const hashCode = (userId: string, code: string) =>
  createHash("sha256").update(`reset.${userId}.${code}.${config.SESSION_SECRET}`).digest("hex");

const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** "01712345678" → "01•••••••78" */
const maskPhone = (p: string) => `${p.slice(0, 2)}${"•".repeat(Math.max(0, p.length - 4))}${p.slice(-2)}`;

const limiter = (limit: number, error: string) =>
  rateLimit({ windowMs: 15 * 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false, message: { error } });

const email = z.string().trim().toLowerCase().email("Enter a valid email");

/** Send a reset code to the office phone if `email` is an active admin. Same reply whether or not it is. */
recoveryRouter.post("/request", limiter(5, "Too many reset requests. Try again in 15 minutes."), async (req, res) => {
  const data = body(req, z.object({ email }));
  const settings = await getSettings();
  const office = normalizeBdPhone(settings.contactPhone);
  if (!smsConfigured() || !office) {
    throw new HttpError(503, "Password reset by SMS is not available: SMS or the office phone in Settings is not set up. Ask your system administrator to reset it with create-admin --reset.");
  }
  const reply = { sentTo: maskPhone(office), expiresInMinutes: CODE_TTL_MS / 60_000 };

  const user = await prisma.user.findUnique({ where: { email: data.email } });
  if (!user || !user.isActive || user.role !== "ADMIN") {
    res.json(reply);
    return;
  }

  const hourAgo = new Date(Date.now() - 3_600_000);
  const [recent, totalLastHour] = await Promise.all([
    prisma.passwordReset.findMany({ where: { userId: user.id, createdAt: { gte: hourAgo } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.smsMessage.count({ where: { kind: "OTP", createdAt: { gte: hourAgo } } }),
  ]);
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_COOLDOWN_MS) {
    res.json(reply); // a code was just sent; the client waits before offering "resend"
    return;
  }
  if (recent.length >= MAX_PER_USER_PER_HOUR || totalLastHour >= MAX_TOTAL_PER_HOUR) {
    logger.warn({ userId: user.id, recent: recent.length, totalLastHour }, "password reset SMS cap reached");
    res.json(reply);
    return;
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.passwordReset.create({
    data: { userId: user.id, codeHash: hashCode(user.id, code), expiresAt: new Date(Date.now() + CODE_TTL_MS), ip: req.ip },
  });

  const text = (c: string) => `STMS: ${c} is the password reset code for ${user.email}. Valid for 10 minutes. Do not share it.`;
  const sent = await sendAndLog(
    "OTP",
    [{ tenantId: null, name: "Office phone", apartment: null, phone: office, message: text(code), logMessage: text("******") }],
    undefined,
  );
  await audit(undefined, "password-reset-request", "User", user.id, { ip: req.ip ?? null, sent: sent.sent === 1 });
  res.json(reply);
});

const resetSchema = z.object({
  email,
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
  newPassword: z.string().min(8, "Use at least 8 characters").max(200),
});

/** Check the code and set a new password. Signs this browser in and revokes all other sessions. */
recoveryRouter.post("/reset", limiter(15, "Too many attempts. Try again in 15 minutes."), async (req, res) => {
  const data = body(req, resetSchema);
  const invalid = new HttpError(400, "The code is wrong or has expired. Request a new one.");

  const user = await prisma.user.findUnique({ where: { email: data.email } });
  if (!user || !user.isActive || user.role !== "ADMIN") throw invalid;
  const reset = await prisma.passwordReset.findFirst({
    where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!reset || reset.attempts >= MAX_ATTEMPTS) throw invalid;

  if (!sameHash(reset.codeHash, hashCode(user.id, data.code))) {
    const { attempts } = await prisma.passwordReset.update({ where: { id: reset.id }, data: { attempts: { increment: 1 } } });
    const left = MAX_ATTEMPTS - attempts;
    throw new HttpError(400, left > 0 ? `Wrong code. ${left} ${left === 1 ? "try" : "tries"} left.` : "Wrong code. Request a new one.");
  }

  const passwordHash = await hashPassword(data.newPassword);
  await prisma.$transaction([
    prisma.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: user.id }, data: { passwordHash, lastLoginAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);
  await audit(user.id, "password-reset", "User", user.id, { ip: req.ip ?? null });

  const { token, expiresAt } = await createSession(user.id, { userAgent: req.get("user-agent"), ip: req.ip });
  setSessionCookie(res, token, expiresAt);
  res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});
