import type { Metadata } from "next";
import { MessageSquare } from "lucide-react";
import { SmsComposer } from "@/components/forms/sms-composer";
import { SmsLogItem } from "@/components/sms-log-item";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { api } from "@/lib/api.server";
import type { SmsLogEntry, TenantListItem } from "@/lib/types";

export const metadata: Metadata = { title: "SMS" };

export default async function SmsPage() {
  const [{ items: tenants }, { items: history }] = await Promise.all([
    api<{ items: TenantListItem[] }>("/tenants?status=active"),
    api<{ items: SmsLogEntry[] }>("/sms/log?limit=20"),
  ]);

  return (
    <>
      <PageHeader title="SMS" description="Send a message to tenants or any mobile number. Bill reminders are sent from Billing." />
      <div className="grid gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <SmsComposer tenants={tenants} />
        </div>
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader
            title="Recent SMS"
            description="Bills, payment confirmations and messages, newest first"
            action={
              <ButtonLink href="/sms/log" variant="outline" size="sm">
                Full log
              </ButtonLink>
            }
          />
          {history.length === 0 ? (
            <EmptyState icon={MessageSquare} title="No messages yet" />
          ) : (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {history.map((m) => (
                <SmsLogItem key={m.id} m={m} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
