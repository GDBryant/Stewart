// formatAtlassianError end-to-end (ASD-8): server detail must always reach tool output —
// for the mapped codes via opts.detail, and for Upstream codes when the detail lives only in opts.
import { describe, expect, it } from "vitest";
import { formatAtlassianError } from "../src/api.js";
import { AtlassianError } from "../src/types.js";

describe("formatAtlassianError", () => {
  it("Upstream with opts.detail appends the detail verbatim (e.g. a preflight 404 surfaced as Upstream)", () => {
    const e = new AtlassianError("Upstream", "Atlassian HTTP 400", { status: 400, detail: "issuetype 'Bug' does not exist for project ASD" });
    expect(formatAtlassianError(e)).toBe("Atlassian request failed (HTTP 400): Atlassian HTTP 400 — issuetype 'Bug' does not exist for project ASD");
  });

  it("Upstream without opts.detail keeps the existing shape (409/429 carry no detail)", () => {
    expect(formatAtlassianError(new AtlassianError("Upstream", "page was modified (409); do not retry", { status: 409 })))
      .toBe("Atlassian request failed (HTTP 409): page was modified (409); do not retry");
    expect(formatAtlassianError(new AtlassianError("Upstream", "Atlassian upstream error (500)", { status: 500 })))
      .toBe("Atlassian request failed (HTTP 500): Atlassian upstream error (500)");
  });

  it("Upstream whose message already ends with the detail is not duplicated (client.throwFor bakes 4xx detail into the message)", () => {
    const e = new AtlassianError("Upstream", "Atlassian HTTP 400 — the server said no", { status: 400, detail: "the server said no" });
    expect(formatAtlassianError(e)).toBe("Atlassian request failed (HTTP 400): Atlassian HTTP 400 — the server said no");
  });

  it("NoAccess (403) carries opts.detail verbatim", () => {
    const e = new AtlassianError("NoAccess", "No permission for this Atlassian resource (403)", { status: 403, detail: "Permission to view projects is denied." });
    expect(formatAtlassianError(e)).toBe("No permission to access this Atlassian resource; tell the user and do not retry. — Permission to view projects is denied.");
  });

  it("NotFound (404) carries opts.detail verbatim", () => {
    const e = new AtlassianError("NotFound", "Resource not found or no permission (404)", { status: 404, detail: "Project does not exist or you do not have permission to view it." });
    expect(formatAtlassianError(e)).toBe("Atlassian resource not found or no permission; tell the user and do not retry. — Project does not exist or you do not have permission to view it.");
  });

  it("NoAccess/NotFound without opts.detail keep the base text", () => {
    expect(formatAtlassianError(new AtlassianError("NoAccess", "No permission for this Atlassian resource (403)", { status: 403 })))
      .toBe("No permission to access this Atlassian resource; tell the user and do not retry.");
    expect(formatAtlassianError(new AtlassianError("NotFound", "Resource not found or no permission (404)", { status: 404 })))
      .toBe("Atlassian resource not found or no permission; tell the user and do not retry.");
  });

  it("RateLimited and Network are unchanged", () => {
    expect(formatAtlassianError(new AtlassianError("RateLimited", "Rate limited; retry after 7s", { status: 429, retryAfterSec: 7 })))
      .toBe("Atlassian rate limited; retry after 7s.");
    expect(formatAtlassianError(new AtlassianError("Network", "fetch failed"))).toBe("Could not reach Atlassian: fetch failed");
  });

  it("a plain Error falls through to errorMessage", () => {
    expect(formatAtlassianError(new Error("boom"))).toBe("boom");
  });
});
