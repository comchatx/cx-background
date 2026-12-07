import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { box, messages, textOf, until } from "./box.js";

// The two things only a run settles, under the pinned pi and pi-background.
afterEach(() => { vi.unstubAllEnvs(); });

it("a bash command that outlives its timeout moves to the background, and pi 1.7.0 takes the moved result without structured content", async () => {
  const results: { isError: boolean; structured: unknown; text: string; timeout: unknown }[] = [];
  const probe = (pi: ExtensionAPI): void => {
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash") results.push({ isError: event.isError, structured: event.structuredContent, text: textOf(event.content), timeout: event.input.timeout });
    });
  };
  const pi = await box([probe]);
  try {
    pi.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("bash", { command: "echo begun; sleep 4; echo ended", timeout: 1 })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxText("Moved.")]),
    ]);
    await pi.session.prompt("run it");
    expect(results).toHaveLength(1);
    expect(results[0]!.isError).toBe(false);
    expect(results[0]!.structured).toBeUndefined();
    expect(results[0]!.text).toMatch(/moved to the background as bg1\./);
    expect(results[0]!.text).toMatch(/\nlog: \S*\/pi-bg\/\d+-bg1\.log$/);
    const toolMessage = messages(pi.session).find((one) => one.role === "toolResult" && one.toolName === "bash");
    expect(toolMessage?.isError).toBe(false);
    expect(textOf(toolMessage?.content)).toContain("moved to the background as bg1");
    const end = await until(() => messages(pi.session).find((one) => one.customType === "background-job"), "the job's end");
    expect((end.details as { headline: string }).headline).toMatch(/^bg1 exited 0 · \d+s$/);
  } finally {
    await pi.close();
  }
}, 30_000);

it("an extension's timer stops a moved job with /bg kill, with no model call, and pi-background records it killed", async () => {
  let api: ExtensionAPI | undefined;
  const probe = (pi: ExtensionAPI): void => { api = pi; };
  const pi = await box([probe]);
  try {
    pi.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("bash", { command: "sleep 30", timeout: 1 })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxText("Moved.")]),
    ]);
    await pi.session.prompt("run it");
    const calls = pi.faux.state.callCount;
    await new Promise<void>((done) => setTimeout(() => { void api!.sendUserMessage("/bg kill bg1", { expandPromptTemplates: true } as never); done(); }, 200));
    const end = await until(() => messages(pi.session).find((one) => one.customType === "background-job"), "the job's end");
    expect((end.details as { headline: string }).headline).toMatch(/^bg1 killed · \d+s$/);
    expect(pi.faux.state.callCount).toBe(calls);
    expect(messages(pi.session).filter((one) => one.role === "user").map((one) => textOf(one.content))).toEqual(["run it"]);
    expect(pi.notices).toContain("Stopping bg1");
  } finally {
    await pi.close();
  }
}, 30_000);
