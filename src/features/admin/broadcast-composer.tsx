"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select-field";
import { TextArea } from "@/components/ui/text-area";
import { audienceLabels, broadcastAudiences, type BroadcastAudience } from "@/lib/broadcast-audience";
import { createBroadcastAction, previewAudienceAction, sendBroadcastTestAction } from "@/server/actions/admin-broadcasts";
import { blankDraft, draftPayload, EmailComposeFields, EmailPreview, type DraftErrors, type EmailDraft } from "./email-compose";

type AudienceCheck = { count: number; excluded: Record<string, number>; invalid: string[]; invalidCount: number; sample: string[] };

const exclusionLabels: Record<string, string> = {
  suppressed: "unsubscribed or bounced",
  opted_out: "turned off product news",
  hidden: "showcase accounts",
  banned: "banned",
  deleted: "deleted accounts",
  duplicate: "duplicates",
  invalid: "invalid addresses",
};

export function BroadcastComposer() {
  const router = useRouter();
  const [draft, setDraft] = useState<EmailDraft>(blankDraft);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [audience, setAudience] = useState<BroadcastAudience>("all");
  const [customEmails, setCustomEmails] = useState("");
  const [check, setCheck] = useState<AudienceCheck | null>(null);
  const [confirming, setConfirming] = useState(false);

  const audienceAction = useAction(previewAudienceAction);
  const testAction = useAction(sendBroadcastTestAction);
  const createAction = useAction(createBroadcastAction);

  const audienceInput = { audience, customEmails: audience === "custom" ? customEmails : undefined };

  const runCheck = async () => {
    const res = await audienceAction.executeAsync(audienceInput);
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.data) setCheck(res.data);
  };

  const validationFailed = (res: { validationErrors?: unknown } | undefined) => {
    if (!res?.validationErrors) return false;
    setErrors(res.validationErrors as DraftErrors);
    toast.error("Check the email and try again.");
    return true;
  };

  const sendTest = async () => {
    const res = await testAction.executeAsync(draftPayload(draft));
    if (res?.serverError) return void toast.error(res.serverError);
    if (validationFailed(res)) return;
    toast(res?.data?.status === "logged" ? "No email transport is set up here, so the test was written to the server log." : `Test sent to ${res?.data?.email}`);
  };

  const openConfirm = async () => {
    if (!check) return void toast.error("Check the audience first.");
    if (check.count === 0) return void toast.error("No one in this audience can receive it.");
    setConfirming(true);
  };

  const send = async () => {
    if (!check) return;
    const res = await createAction.executeAsync({ ...draftPayload(draft), ...audienceInput, expectedCount: check.count });
    if (res?.serverError) return void toast.error(res.serverError);
    if (validationFailed(res)) return setConfirming(false);
    if (!res?.data) return;
    toast(`Queued for ${res.data.total.toLocaleString("en-US")} people. The first batch goes out within 5 minutes.`);
    router.push(`/admin/emails/broadcasts/${res.data.id}`);
  };

  const excludedSummary = check
    ? Object.entries(check.excluded)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n.toLocaleString("en-US")} ${exclusionLabels[k] ?? k}`)
        .join(", ")
    : "";

  return (
    <div className="grid gap-4 large:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <Card as="section" className="flex min-w-0 flex-col gap-6 p-6">
        <h2 className="text-title-lg text-on-surface">Message</h2>
        <EmailComposeFields
          preheader
          value={draft}
          errors={errors}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }));
            setErrors({});
          }}
        />
        <EmailPreview draft={draft} withUnsubscribe onErrors={setErrors} />
      </Card>

      <div className="flex min-w-0 flex-col gap-4">
        <Card as="section" className="flex flex-col gap-4 p-6">
          <h2 className="text-title-lg text-on-surface">Audience</h2>
          <SelectField
            label="Send to"
            value={audience}
            options={broadcastAudiences.map((a) => ({ value: a, label: audienceLabels[a] }))}
            onChange={(e) => {
              setAudience(e.target.value as BroadcastAudience);
              setCheck(null);
            }}
          />
          {audience === "custom" && (
            <TextArea
              label="Email addresses"
              rows={6}
              value={customEmails}
              supportingText="One per line, or separated by commas. Up to 5,000."
              onChange={(e) => {
                setCustomEmails(e.target.value);
                setCheck(null);
              }}
            />
          )}
          <p className="text-body-md text-on-surface-variant">Showcase accounts, banned users, anyone who unsubscribed or bounced, and users who turned off product news are left out automatically. Every email has an unsubscribe link.</p>
          <Button variant="outlined" className="self-start" onClick={runCheck} loading={audienceAction.isPending}>
            {check ? "Check again" : "Check audience"}
          </Button>
          {check && (
            <div className="rounded-md bg-surface-container p-4 text-body-md">
              <p className="text-title-md text-on-surface">{check.count.toLocaleString("en-US")} recipients</p>
              {excludedSummary && <p className="mt-1 text-on-surface-variant">Left out: {excludedSummary}.</p>}
              {check.invalidCount > 0 && (
                <p className="mt-1 text-error">
                  {check.invalidCount} line{check.invalidCount === 1 ? "" : "s"} skipped as invalid: {check.invalid.join(", ")}
                  {check.invalidCount > check.invalid.length ? "…" : ""}
                </p>
              )}
            </div>
          )}
        </Card>

        <Card as="section" className="flex flex-col gap-3 p-6">
          <h2 className="text-title-lg text-on-surface">Send</h2>
          <p className="text-body-md text-on-surface-variant">The cron sends in small batches every 5 minutes between 8 a.m. and 8 p.m. Central, with a daily cap across all broadcasts. You can cancel while it&apos;s sending.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outlined" onClick={sendTest} loading={testAction.isPending}>
              Send test to me
            </Button>
            <Button onClick={openConfirm} disabled={!check || check.count === 0}>
              {check ? `Send to ${check.count.toLocaleString("en-US")}` : "Send"}
            </Button>
          </div>
        </Card>
      </div>

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Send this broadcast?"
        description={
          <>
            “<span className="text-on-surface">{draft.subject.trim()}</span>” goes to {check?.count.toLocaleString("en-US")} recipients ({audienceLabels[audience].toLowerCase()}). Once a batch is out it can&apos;t be recalled.
          </>
        }
        actions={
          <>
            <Button variant="text" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button onClick={send} loading={createAction.isPending}>
              Start sending
            </Button>
          </>
        }
      />
    </div>
  );
}
