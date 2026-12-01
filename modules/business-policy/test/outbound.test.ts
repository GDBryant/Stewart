import type { ChatMessage } from "@stewart/kernel";
import { describe, expect, it } from "vitest";
import { applyOutbound } from "../src/api.js";

const SECRET = "password=hunter2";

describe("applyOutbound redaction contract", () => {
  it("redacts password lines in user text instead of blocking", () => {
    const out = applyOutbound([{ role: "user", content: `keep\n${SECRET}\ntail` }], ["passwords"]);
    expect(out.blocked).toEqual([]);
    expect(out.redacted).toHaveLength(1);
    expect(out.messages[0]?.content).toBe("keep\n[Stewart: secret redacted]\ntail");
  });

  it("withholds an uninspectable tool result and blocks an uninspectable user payload", () => {
    const huge = `password=abc${"x".repeat(2_000_000)}`;
    const tool = applyOutbound([{ role: "tool", toolCallId: "t", content: huge }], ["passwords"]);
    expect(tool.withheld).toHaveLength(1);
    expect(tool.messages[0]?.content).toContain("withheld");
    const user = applyOutbound([{ role: "user", content: huge }], ["passwords"]);
    expect(user.blocked).toHaveLength(1);
  });

  it("omits a hitting historical call and only its result within the originating batch", () => {
    const messages: ChatMessage[] = [
      { role: "assistant", content: "", toolCalls: [{ id: "x", name: "write", arguments: { api_key: "abc" } }] },
      { role: "tool", toolCallId: "x", content: "done" },
      { role: "assistant", content: "", toolCalls: [{ id: "x", name: "write", arguments: { path: "clean" } }] },
      { role: "tool", toolCallId: "x", content: "done again" },
    ];
    const out = applyOutbound(messages, ["passwords"]);
    expect(out.blocked.map((v) => [v.where, v.rule])).toEqual([["tool", "passwords"]]);
    expect(out.messages.filter((m) => m.role === "tool")).toHaveLength(1);
    expect(out.messages.filter((m) => m.role === "tool")[0]?.content).toBe("done again");
    expect(JSON.stringify(out.messages)).not.toContain("abc");
    expect(JSON.stringify(out.messages)).toContain("tool call omitted by business policy");
  });

  it("keeps safe sibling calls and results", () => {
    const messages: ChatMessage[] = [
      {
        role: "assistant",
        content: "working",
        toolCalls: [
          { id: "bad", name: "write", arguments: { password: "abc" } },
          { id: "good", name: "read", arguments: { path: "a.ts" } },
        ],
      },
      { role: "tool", toolCallId: "bad", content: "bad result" },
      { role: "tool", toolCallId: "good", content: "good result" },
    ];
    const out = applyOutbound(messages, ["passwords"]);
    const assistant = out.messages.find((m) => m.role === "assistant");
    expect(assistant?.toolCalls?.map((c) => c.id)).toEqual(["good"]);
    expect(out.messages.some((m) => m.role === "tool" && m.toolCallId === "good")).toBe(true);
    expect(out.messages.some((m) => m.role === "tool" && m.toolCallId === "bad")).toBe(false);
  });

  it("privacy still withholds a tool result even when passwords also match", () => {
    const out = applyOutbound([{ role: "tool", toolCallId: "t", content: `${SECRET}\njane@example.com` }], ["passwords", "privacy"]);
    expect(out.withheld.map((v) => v.rule)).toContain("privacy");
    expect(out.messages[0]?.content).toContain("withheld");
  });

  it("privacy still blocks user and assistant content", () => {
    const out = applyOutbound([{ role: "user", content: "mail jane@example.com" }], ["passwords", "privacy"]);
    expect(out.blocked.map((v) => v.rule)).toEqual(["privacy"]);
  });
});
