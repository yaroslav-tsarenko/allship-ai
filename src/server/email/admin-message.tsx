import "server-only";
import { eq } from "drizzle-orm";
import { render } from "react-email";
import { site } from "@/content/site";
import { AdminMessageEmail, type AdminMessageFooter } from "@/emails/admin-message-email";
import { greetingFor, markdownLiteToText, personalize, safeHref } from "@/lib/email-markdown";
import { db } from "@/server/db/client";
import { emailSend } from "@/server/db/schema";
import { oneClickUnsubscribeUrl, unsubscribePageUrl } from "@/server/nurture/links";
import { sendEmail, type EmailCategory } from "./send";

export type AdminMessageContent = { subject: string; preheader?: string | null; body: string; ctaLabel?: string | null; ctaUrl?: string | null };
export type AdminMessageRecipient = { email: string; userId?: string | null; firstName?: string | null };

export function marketingFooter(email: string): AdminMessageFooter {
  return { reason: "You're getting this because you have an AllShip AI account or subscribed to our updates.", unsubscribeLabel: "Unsubscribe", unsubscribeUrl: unsubscribePageUrl(email) };
}

function compose(content: AdminMessageContent, recipient: AdminMessageRecipient, footer?: AdminMessageFooter) {
  const vars = { firstName: recipient.firstName };
  const subject = personalize(content.subject, vars);
  const body = personalize(content.body, vars);
  const preview = personalize(content.preheader?.trim() || markdownLiteToText(body).split("\n")[0]!.slice(0, 140), vars);
  const actionUrl = content.ctaUrl ? safeHref(content.ctaUrl) : null;
  const element = <AdminMessageEmail preview={preview} greeting={greetingFor(recipient.firstName)} body={body} actionLabel={actionUrl ? content.ctaLabel : null} actionUrl={actionUrl} footer={footer} />;
  return { subject, element };
}

export async function renderAdminMessage(content: AdminMessageContent, recipient: AdminMessageRecipient, withUnsubscribe: boolean) {
  const { subject, element } = compose(content, recipient, withUnsubscribe ? marketingFooter(recipient.email) : undefined);
  return { subject, html: await render(element) };
}

type SendOptions = { category: EmailCategory; tag: string; sequence: string; template: string; withUnsubscribe: boolean; log?: boolean };

export async function sendAdminMessage(content: AdminMessageContent, recipient: AdminMessageRecipient, opts: SendOptions) {
  const email = recipient.email.trim().toLowerCase();
  const { subject, element } = compose(content, { ...recipient, email }, opts.withUnsubscribe ? marketingFooter(email) : undefined);
  const [claim] = opts.log === false
    ? []
    : await db
        .insert(emailSend)
        .values({ sequence: opts.sequence, step: 0, email, userId: recipient.userId ?? null, template: opts.template, subject: subject.slice(0, 300), category: opts.category, status: "sending" })
        .returning({ id: emailSend.id });
  try {
    const result = await sendEmail({
      to: email,
      subject,
      react: element,
      tag: opts.tag,
      category: opts.category,
      replyTo: site.email,
      unsubscribeUrl: opts.withUnsubscribe ? oneClickUnsubscribeUrl(email) : undefined,
    });
    if (claim) await db.update(emailSend).set(result.status === "suppressed" ? { status: "skipped", error: "suppressed" } : { status: "sent" }).where(eq(emailSend.id, claim.id));
    return result;
  } catch (error) {
    if (claim) await db.update(emailSend).set({ status: "failed", error: error instanceof Error ? error.message.slice(0, 500) : "send failed" }).where(eq(emailSend.id, claim.id));
    throw error;
  }
}
