import { Button, Link, Text } from "react-email";
import { Fragment, type ReactNode } from "react";
import { parseMarkdownLite, type MdInline } from "@/lib/email-markdown";
import { EmailLayout, emailStyles } from "./layout";

export type AdminMessageFooter = { reason: string; unsubscribeUrl: string; unsubscribeLabel: string };

export type AdminMessageEmailProps = {
  preview: string;
  greeting: string;
  body: string;
  actionLabel?: string | null;
  actionUrl?: string | null;
  signature?: string;
  footer?: AdminMessageFooter;
};

const link = { color: "#005bb3", textDecoration: "underline" } as const;

function renderInline(nodes: MdInline[]): ReactNode[] {
  return nodes.map((n, i) => {
    if (n.type === "text") return <Fragment key={i}>{n.value}</Fragment>;
    if (n.type === "break") return <br key={i} />;
    if (n.type === "bold") return <strong key={i} style={{ color: "#1a1c20", fontWeight: 600 }}>{renderInline(n.children)}</strong>;
    return (
      <Link key={i} href={n.href} style={link}>
        {renderInline(n.children)}
      </Link>
    );
  });
}

export function AdminMessageEmail({ preview, greeting, body, actionLabel, actionUrl, signature = "The AllShip AI team", footer }: AdminMessageEmailProps) {
  const paragraphs = parseMarkdownLite(body);
  return (
    <EmailLayout
      preview={preview}
      footer={
        footer ? (
          <Text style={{ ...emailStyles.muted, marginBottom: "8px" }}>
            {footer.reason}{" "}
            <Link href={footer.unsubscribeUrl} style={link}>
              {footer.unsubscribeLabel}
            </Link>
          </Text>
        ) : undefined
      }
    >
      <Text style={emailStyles.p}>{greeting}</Text>
      {paragraphs.map((p, i) => (
        <Text key={i} style={emailStyles.p}>
          {renderInline(p)}
        </Text>
      ))}
      {actionLabel && actionUrl ? (
        <Button href={actionUrl} style={{ ...emailStyles.button, margin: "8px 0 24px" }}>
          {actionLabel}
        </Button>
      ) : null}
      <Text style={emailStyles.p}>{signature}</Text>
      {actionLabel && actionUrl ? <Text style={emailStyles.muted}>If the button does not work, open this link: {actionUrl}</Text> : null}
    </EmailLayout>
  );
}

AdminMessageEmail.PreviewProps = {
  preview: "A quick update about your account",
  greeting: "Hi Emily,",
  body: "Thanks for shipping with **AllShip AI**. We've added live tracking to every booked load.\n\nRead more on [our blog](https://allship.ai/blog).",
  actionLabel: "Open your dashboard",
  actionUrl: "https://allship.ai/app",
} satisfies AdminMessageEmailProps;

export default AdminMessageEmail;
