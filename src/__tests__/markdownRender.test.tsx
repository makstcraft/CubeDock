import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../components/Markdown";

describe("Markdown component", () => {
  it("renders headings, lists and links with no raw HTML", () => {
    const html = renderToStaticMarkup(<Markdown text={"## New\n- **Bold** [notes](https://github.com/makstcraft/CubeDock/releases) [x](https://evil.example)\n<script>alert(1)</script>"} openLink={() => {}} />);
    expect(html).toContain("<h4 class=\"md-h\">New</h4>");
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain("href=\"https://github.com/makstcraft/CubeDock/releases\"");
    expect(html).not.toContain("href=\"https://evil.example");
    expect(html).toContain("(https://evil.example)");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
