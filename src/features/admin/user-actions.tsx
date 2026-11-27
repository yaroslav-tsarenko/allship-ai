"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { deleteUserAction, sendPasswordResetAction, sendUserEmailAction, setUserBanAction, setUserRoleAction, updateUserProfileAction } from "@/server/actions/admin-users";
import { blankDraft, draftPayload, EmailComposeFields, EmailPreview, type DraftErrors, type EmailDraft } from "./email-compose";

export type ManagedUser = { id: string; name: string; email: string; firstName: string | null; lastName: string | null; phone: string | null; role: string | null; banned: boolean };

type Mode = "edit" | "role" | "ban" | "unban" | "reset" | "delete" | "email" | null;

type Result = { serverError?: string; validationErrors?: unknown } | undefined;

function splitName(u: ManagedUser) {
  if (u.firstName) return { firstName: u.firstName, lastName: u.lastName ?? "" };
  const [first = "", ...rest] = u.name.trim().split(/\s+/);
  return { firstName: first, lastName: rest.join(" ") };
}

export function UserActions({ user, isSelf, deleteBlockers }: { user: ManagedUser; isSelf: boolean; deleteBlockers: string[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [profile, setProfile] = useState({ ...splitName(user), phone: user.phone ?? "" });
  const [profileErrors, setProfileErrors] = useState<Record<string, string[]>>({});
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [draft, setDraft] = useState<EmailDraft>(blankDraft);
  const [draftErrors, setDraftErrors] = useState<DraftErrors>({});

  const profileAction = useAction(updateUserProfileAction);
  const roleAction = useAction(setUserRoleAction);
  const banAction = useAction(setUserBanAction);
  const resetAction = useAction(sendPasswordResetAction);
  const deleteAction = useAction(deleteUserAction);
  const emailAction = useAction(sendUserEmailAction);

  const isAdmin = user.role === "admin";
  const close = () => setMode(null);

  const open = (next: Exclude<Mode, null>) => {
    if (next === "edit") {
      setProfile({ ...splitName(user), phone: user.phone ?? "" });
      setProfileErrors({});
    }
    if (next === "ban") {
      setReason("");
      setReasonError(undefined);
    }
    if (next === "email") setDraftErrors({});
    setMode(next);
  };

  const finish = (res: Result, done: string) => {
    if (res?.serverError) {
      toast.error(res.serverError);
      return false;
    }
    if (res?.validationErrors) {
      toast.error("Check the form and try again.");
      return false;
    }
    toast(done);
    close();
    router.refresh();
    return true;
  };

  const saveProfile = async () => {
    const res = await profileAction.executeAsync({ userId: user.id, firstName: profile.firstName.trim(), lastName: profile.lastName.trim(), phone: profile.phone.trim() });
    if (res?.validationErrors) setProfileErrors(res.validationErrors as Record<string, string[]>);
    finish(res, "Profile updated");
  };

  const toggleRole = async () => finish(await roleAction.executeAsync({ userId: user.id, role: isAdmin ? "user" : "admin" }), isAdmin ? "Admin role removed" : "Admin role granted");

  const ban = async () => {
    if (reason.trim().length < 5) return setReasonError("Add a reason of at least 5 characters");
    finish(await banAction.executeAsync({ userId: user.id, banned: true, reason: reason.trim() }), "User banned and signed out everywhere");
  };

  const unban = async () => finish(await banAction.executeAsync({ userId: user.id, banned: false }), "User unbanned");

  const reset = async () => finish(await resetAction.executeAsync({ userId: user.id }), `Reset link sent to ${user.email}`);

  const remove = async () => {
    const res = await deleteAction.executeAsync({ userId: user.id });
    if (res?.serverError) return void toast.error(res.serverError);
    toast("User deleted");
    close();
    router.replace("/admin/users");
  };

  const sendEmail = async () => {
    const res = await emailAction.executeAsync({ userId: user.id, ...draftPayload(draft) });
    if (res?.validationErrors) {
      setDraftErrors(res.validationErrors as DraftErrors);
      return void toast.error("Check the email and try again.");
    }
    if (finish(res, res?.data?.status === "logged" ? "No email transport is set up here, so the message was written to the server log." : `Email sent to ${user.email}`)) setDraft(blankDraft);
  };

  const cancel = (
    <Button variant="text" onClick={close}>
      Cancel
    </Button>
  );

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => open("email")}>Send email</Button>
        <Button variant="outlined" onClick={() => open("edit")}>
          Edit
        </Button>
        <Button variant="outlined" onClick={() => open("reset")} disabled={user.banned}>
          Send reset link
        </Button>
        <Button variant="outlined" onClick={() => open("role")} disabled={isSelf && isAdmin} title={isSelf && isAdmin ? "You can't remove your own admin role" : undefined}>
          {isAdmin ? "Remove admin" : "Make admin"}
        </Button>
        {user.banned ? (
          <Button variant="outlined" onClick={() => open("unban")}>
            Unban
          </Button>
        ) : (
          <Button variant="text" className="text-error" onClick={() => open("ban")} disabled={isSelf}>
            Ban
          </Button>
        )}
        <Button variant="text" className="text-error" onClick={() => open("delete")} disabled={isSelf}>
          Delete
        </Button>
      </div>

      <Dialog
        open={mode === "edit"}
        onOpenChange={(o) => !o && close()}
        title="Edit profile"
        description={user.email}
        actions={
          <>
            {cancel}
            <Button onClick={saveProfile} loading={profileAction.isPending}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <TextField label="First name" required maxLength={60} value={profile.firstName} error={profileErrors.firstName?.[0]} onChange={(e) => setProfile((p) => ({ ...p, firstName: e.target.value }))} />
          <TextField label="Last name" maxLength={60} value={profile.lastName} error={profileErrors.lastName?.[0]} onChange={(e) => setProfile((p) => ({ ...p, lastName: e.target.value }))} />
          <TextField label="Phone" type="tel" maxLength={32} value={profile.phone} error={profileErrors.phone?.[0]} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} />
        </div>
      </Dialog>

      <Dialog
        open={mode === "role"}
        onOpenChange={(o) => !o && close()}
        title={isAdmin ? "Remove admin role?" : "Make this user an admin?"}
        description={
          isAdmin ? (
            <>
              <span className="text-on-surface">{user.name}</span> loses access to the admin console right away.
            </>
          ) : (
            <>
              <span className="text-on-surface">{user.name}</span> gets full access to the admin console, including payments, users and emails. They also need two-step verification before they can open it.
            </>
          )
        }
        actions={
          <>
            {cancel}
            <Button variant={isAdmin ? "danger" : "filled"} onClick={toggleRole} loading={roleAction.isPending}>
              {isAdmin ? "Remove admin" : "Make admin"}
            </Button>
          </>
        }
      />

      <Dialog
        open={mode === "ban"}
        onOpenChange={(o) => !o && close()}
        title="Ban this user?"
        description={
          <>
            <span className="text-on-surface">{user.email}</span> is signed out everywhere and can&apos;t sign in until you unban the account.
          </>
        }
        actions={
          <>
            {cancel}
            <Button variant="danger" onClick={ban} loading={banAction.isPending}>
              Ban user
            </Button>
          </>
        }
      >
        <TextArea
          label="Reason"
          required
          rows={3}
          maxLength={300}
          showCount
          value={reason}
          error={reasonError}
          supportingText="Saved to the account and the audit log. The user doesn't see it."
          onChange={(e) => {
            setReason(e.target.value);
            setReasonError(undefined);
          }}
        />
      </Dialog>

      <Dialog
        open={mode === "unban"}
        onOpenChange={(o) => !o && close()}
        title="Unban this user?"
        description={
          <>
            <span className="text-on-surface">{user.email}</span> can sign in again right away.
          </>
        }
        actions={
          <>
            {cancel}
            <Button onClick={unban} loading={banAction.isPending}>
              Unban
            </Button>
          </>
        }
      />

      <Dialog
        open={mode === "reset"}
        onOpenChange={(o) => !o && close()}
        title="Send a password reset link?"
        description={
          <>
            We email <span className="text-on-surface">{user.email}</span> a link to choose a new password. It expires in 1 hour, and their other sessions end once they reset.
          </>
        }
        actions={
          <>
            {cancel}
            <Button onClick={reset} loading={resetAction.isPending}>
              Send link
            </Button>
          </>
        }
      />

      <Dialog
        open={mode === "delete"}
        onOpenChange={(o) => !o && close()}
        title={deleteBlockers.length || isAdmin ? "This account can't be deleted" : "Delete this user permanently?"}
        description={
          isAdmin ? (
            "Remove the admin role first, then delete the account."
          ) : deleteBlockers.length ? (
            <>
              <span className="text-on-surface">{user.email}</span> has {deleteBlockers.join(", ")}. Those records keep the marketplace history and money trail intact, so the account has to stay. Ban it to block sign-in instead.
            </>
          ) : (
            <>
              <span className="text-on-surface">{user.email}</span>, their sessions, sign-in methods and team memberships are removed. This can&apos;t be undone.
            </>
          )
        }
        actions={
          <>
            {cancel}
            {isAdmin ? null : deleteBlockers.length ? (
              user.banned ? null : (
                <Button variant="danger" onClick={() => open("ban")}>
                  Ban instead
                </Button>
              )
            ) : (
              <Button variant="danger" onClick={remove} loading={deleteAction.isPending}>
                Delete permanently
              </Button>
            )}
          </>
        }
      />

      <Dialog
        open={mode === "email"}
        onOpenChange={(o) => !o && close()}
        title={`Email ${user.name}`}
        description={
          <>
            Sent to <span className="text-on-surface">{user.email}</span> from the AllShip AI address with our branded layout. Replies go to support. It reaches people who unsubscribed from marketing, but not addresses that hard-bounced.
          </>
        }
        className="max-w-[720px]"
        actions={
          <>
            {cancel}
            <Button onClick={sendEmail} loading={emailAction.isPending}>
              Send email
            </Button>
          </>
        }
      >
        <EmailComposeFields
          value={draft}
          errors={draftErrors}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }));
            setDraftErrors({});
          }}
        />
        <EmailPreview draft={draft} userId={user.id} withUnsubscribe={false} onErrors={setDraftErrors} />
      </Dialog>
    </>
  );
}
