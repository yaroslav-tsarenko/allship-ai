import { z } from "zod";
import { safeHref } from "./email-markdown";

export const adminEmailFields = {
  subject: z.string().trim().min(1, "Add a subject").max(200, "Keep the subject under 200 characters"),
  preheader: z.string().trim().max(200, "Keep the preview text under 200 characters").optional(),
  body: z.string().trim().min(1, "Write a message").max(10000, "Keep the message under 10,000 characters"),
  ctaLabel: z.string().trim().max(60, "Keep the button label under 60 characters").optional(),
  ctaUrl: z.string().trim().max(2000).optional(),
};

export function checkCta(v: { ctaLabel?: string; ctaUrl?: string }, ctx: z.RefinementCtx) {
  if (v.ctaUrl && !safeHref(v.ctaUrl)) ctx.addIssue({ code: "custom", path: ["ctaUrl"], message: "Use a full https:// link" });
  if (v.ctaUrl && !v.ctaLabel) ctx.addIssue({ code: "custom", path: ["ctaLabel"], message: "Add a button label" });
  if (v.ctaLabel && !v.ctaUrl) ctx.addIssue({ code: "custom", path: ["ctaUrl"], message: "Add the button link" });
}

export const adminEmailContentSchema = z.object(adminEmailFields).superRefine(checkCta);

export type AdminEmailContent = z.infer<typeof adminEmailContentSchema>;
