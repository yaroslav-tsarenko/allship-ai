import { render } from "react-email";
import { describe, expect, it } from "vitest";
import { AdminMessageEmail } from "@/emails/admin-message-email";
import { firstNameOf, greetingFor, markdownLiteToText, parseMarkdownLite, personalize, safeHref } from "@/lib/email-markdown";

describe("markdown-lite parser", () => {
  it("splits paragraphs on blank lines and keeps single newlines as breaks", () => {
    const out = parseMarkdownLite("First line\nsecond line\n\n\nNext paragraph");
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual([{ type: "text", value: "First line" }, { type: "break" }, { type: "text", value: "second line" }]);
    expect(out[1]).toEqual([{ type: "text", value: "Next paragraph" }]);
  });

  it("parses bold and links, including bold inside link labels", () => {
    const [p] = parseMarkdownLite("Hello **world**, see [the **blog**](https://allship.ai/blog).");
    expect(p).toEqual([
      { type: "text", value: "Hello " },
      { type: "bold", children: [{ type: "text", value: "world" }] },
      { type: "text", value: ", see " },
      { type: "link", href: "https://allship.ai/blog", children: [{ type: "text", value: "the " }, { type: "bold", children: [{ type: "text", value: "blog" }] }] },
      { type: "text", value: "." },
    ]);
  });

  it("autolinks bare URLs without swallowing trailing punctuation", () => {
    const [p] = parseMarkdownLite("Go to https://allship.ai/app.");
    expect(p).toEqual([
      { type: "text", value: "Go to " },
      { type: "link", href: "https://allship.ai/app", children: [{ type: "text", value: "https://allship.ai/app" }] },
      { type: "text", value: "." },
    ]);
  });

  it("drops unsafe link targets and keeps the label as text", () => {
    const [p] = parseMarkdownLite("[click](javascript:alert(1)) and [x](data:text/html,hi)");
    expect(p?.every((n) => n.type === "text")).toBe(true);
    expect(markdownLiteToText("[click](javascript:alert(1))")).not.toContain("javascript");
  });

  it("leaves unmatched markers alone and ignores empty input", () => {
    expect(parseMarkdownLite("2 ** 3 is not bold")).toEqual([[{ type: "text", value: "2 ** 3 is not bold" }]]);
    expect(parseMarkdownLite("  \n\n  ")).toEqual([]);
  });

  it("renders plain text with link targets spelled out", () => {
    expect(markdownLiteToText("Read **this** [guide](https://allship.ai/guide)\n\nBye")).toBe("Read this guide (https://allship.ai/guide)\n\nBye");
    expect(markdownLiteToText("Mail [support@allship.ai](mailto:support@allship.ai)")).toBe("Mail support@allship.ai");
  });
});

describe("safeHref", () => {
  it("allows http, https and mailto only", () => {
    expect(safeHref("https://allship.ai/x?y=1")).toBe("https://allship.ai/x?y=1");
    expect(safeHref("http://example.com")).toBe("http://example.com/");
    expect(safeHref("mailto:support@allship.ai")).toBe("mailto:support@allship.ai");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("/relative")).toBeNull();
    expect(safeHref("ftp://x.y")).toBeNull();
  });
});

describe("personalization", () => {
  it("fills {firstName} variants and falls back to 'there'", () => {
    expect(personalize("Hi {firstName}! {{ first_name }}", { firstName: "Ana" })).toBe("Hi Ana! Ana");
    expect(personalize("Hi {firstName}", { firstName: null })).toBe("Hi there");
    expect(greetingFor("Ana")).toBe("Hi Ana,");
    expect(greetingFor("  ")).toBe("Hi there,");
  });

  it("derives a first name from the profile", () => {
    expect(firstNameOf({ firstName: "Emily", name: "Emily Carter" })).toBe("Emily");
    expect(firstNameOf({ firstName: null, name: "John Smith" })).toBe("John");
    expect(firstNameOf({ firstName: null, name: "john@example.com" })).toBeNull();
    expect(firstNameOf({ firstName: null, name: "Deleted user" })).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});

describe("admin message email", () => {
  it("renders the greeting, formatted body, button and unsubscribe footer", async () => {
    const element = (
      <AdminMessageEmail
        preview="News"
        greeting="Hi Emily,"
        body={"We shipped **live tracking**.\n\nDetails on [the blog](https://allship.ai/blog)."}
        actionLabel="Open AllShip"
        actionUrl="https://allship.ai/app"
        footer={{ reason: "You're getting this because you have an account.", unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "https://allship.ai/unsubscribe?t=abc" }}
      />
    );
    const html = await render(element);
    expect(html).toContain("Hi Emily,");
    expect(html).toContain("<strong");
    expect(html).toContain('href="https://allship.ai/blog"');
    expect(html).toContain("https://allship.ai/unsubscribe?t=abc");
    const text = await render(element, { plainText: true });
    expect(text).toContain("live tracking");
    expect(text).toContain("Open AllShip");
  });

  it("escapes HTML typed into the message", async () => {
    const html = await render(<AdminMessageEmail preview="x" greeting="Hi there," body={"<script>alert(1)</script> <b>hi</b>"} />);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
