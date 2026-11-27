"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { previewAdminEmailAction } from "@/server/actions/admin-users";

export type EmailDraft = { subject: string; preheader: string; body: string; ctaLabel: string; ctaUrl: string };
export const blankDraft: EmailDraft = { subject: "", preheader: "", body: "", ctaLabel: "", ctaUrl: "" };
export type DraftErrors = Partial<Record<keyof EmailDraft, string[]>>;

export function draftPayload(d: EmailDraft) {
  return {
    subject: d.subject.trim(),
    preheader: d.preheader.trim() || undefined,
    body: d.body.trim(),
    ctaLabel: d.ctaLabel.trim() || undefined,
    ctaUrl: d.ctaUrl.trim() || undefined,
  };
}

export function EmailComposeFields({ value, onChange, errors = {}, preheader = false }: { value: EmailDraft; onChange: (patch: Partial<EmailDraft>) => void; errors?: DraftErrors; preheader?: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <TextField label="Subject" required maxLength={200} value={value.subject} error={errors.subject?.[0]} supportingText="{firstName} is replaced with each person's first name." onChange={(e) => onChange({ subject: e.target.value })} />
      {preheader && (
        <TextField label="Preview text (optional)" maxLength={200} value={value.preheader} error={errors.preheader?.[0]} supportingText="Shown next to the subject in most inboxes." onChange={(e) => onChange({ preheader: e.target.value })} />
      )}
      <TextArea
        label="Message"
        required
        rows={8}
        maxLength={10000}
        value={value.body}
        error={errors.body?.[0]}
        supportingText={
          <>
            “Hi {"{firstName}"},” is added for you. Leave a blank line between paragraphs. Use **bold** and [link text](https://allship.ai).
          </>
        }
        onChange={(e) => onChange({ body: e.target.value })}
      />
      <div className="grid gap-4 medium:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <TextField label="Button label (optional)" maxLength={60} value={value.ctaLabel} error={errors.ctaLabel?.[0]} onChange={(e) => onChange({ ctaLabel: e.target.value })} />
        <TextField label="Button link" type="url" inputMode="url" placeholder="https://allship.ai/app" value={value.ctaUrl} error={errors.ctaUrl?.[0]} onChange={(e) => onChange({ ctaUrl: e.target.value })} />
      </div>
    </div>
  );
}

export function EmailPreview({ draft, userId, withUnsubscribe, onErrors }: { draft: EmailDraft; userId?: string; withUnsubscribe: boolean; onErrors?: (errors: DraftErrors) => void }) {
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const { executeAsync, isPending } = useAction(previewAdminEmailAction);

  const load = async () => {
    const res = await executeAsync({ ...draftPayload(draft), userId, withUnsubscribe });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) {
      onErrors?.(res.validationErrors as DraftErrors);
      return void toast.error("Fill in the subject and message first.");
    }
    if (res?.data) setPreview(res.data);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outlined" size="sm" onClick={load} loading={isPending}>
          {preview ? "Refresh preview" : "Preview"}
        </Button>
        {preview && (
          <Button variant="text" size="sm" onClick={() => setPreview(null)}>
            Hide preview
          </Button>
        )}
      </div>
      {preview && (
        <div className="overflow-hidden rounded-md border border-outline-variant">
          <p className="truncate border-b border-outline-variant bg-surface-container px-4 py-2 text-body-md text-on-surface">
            <span className="text-on-surface-variant">Subject: </span>
            {preview.subject}
          </p>
          <iframe title="Email preview" srcDoc={preview.html} sandbox="" className="h-[480px] w-full bg-white" />
        </div>
      )}
    </div>
  );
}
