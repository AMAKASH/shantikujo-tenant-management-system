-- Keep SMS log rows when a payment is deleted (audit trail).
ALTER TABLE "SmsMessage" DROP CONSTRAINT "SmsMessage_paymentId_fkey";
ALTER TABLE "SmsMessage" ADD CONSTRAINT "SmsMessage_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
