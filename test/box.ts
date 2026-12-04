import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fauxProvider } from "@earendil-works/pi-ai";
import { createAgentSession, DefaultResourceLoader, type ExtensionAPI, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";
import { scratch } from "./pi.js";

export async function until<T>(read: () => T | undefined, what: string, tries = 400): Promise<T> {
  for (let n = 0; n < tries; n++) {
    const found = read();
    if (found !== undefined) return found;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`never: ${what}`);
}

/** pi itself, in-process, on a scripted model, with pi-background as the box installs it and the given extensions after it: no vendor is called. */
/** `home` reopens an earlier box's tree; `session` keeps the conversation in a file there (`"new"`) or opens that file again. */
export async function box(extensions: readonly ((pi: ExtensionAPI) => void)[] = [], options: { readonly home?: string; readonly session?: "new" | string } = {}) {
  const home = options.home ?? scratch();
  const agentDir = join(home, ".pi", "agent");
  const cwd = join(home, "tenant");
  const person = join(cwd, "board", "seller");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(person, { recursive: true });
  const sessions = join(home, "sessions");
  vi.stubEnv("HOME", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  vi.stubEnv("PI_AGENT_HOME", agentDir);
  vi.stubEnv("CX_PERSON_FACTS", `Their board directory is ${person}/.`);
  // pi-background ships TypeScript; loaded by name, as pi loads it, so the typecheck does not compile the maker's source.
  const background = ((await import("pi-background/extensions/background.ts" as string)) as { default: (pi: ExtensionAPI) => void }).default;
  const faux = fauxProvider();
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [(pi: ExtensionAPI) => background(pi), ...extensions] } as never);
  await resourceLoader.reload();
  const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json") });
  modelRuntime.registerNativeProvider(faux.provider);
  await modelRuntime.setRuntimeApiKey(faux.getModel().provider, "stand-in");
  const { session } = await createAgentSession({ cwd, agentDir, model: faux.getModel(), modelRuntime, resourceLoader, sessionManager: options.session === undefined ? SessionManager.inMemory(cwd) : options.session === "new" ? SessionManager.create(cwd, sessions) : SessionManager.open(options.session, sessions),
    settingsManager: SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } }) } as never);
  const notices: string[] = [];
  const errors: string[] = [];
  const widgets = new Map<string, readonly string[] | undefined>();
  const quiet = ["select", "confirm", "input", "onTerminalInput", "setStatus", "setWorkingMessage", "setWorkingVisible", "setWorkingIndicator", "setHiddenThinkingLabel",
    "setFooter", "setHeader", "setTitle", "pasteToEditor", "setEditorText", "getEditorText", "editor", "addAutocompleteProvider", "setEditorComponent",
    "getEditorComponent", "getAllThemes", "getTheme", "setTheme", "getToolsExpanded", "setToolsExpanded"];
  const ui = {
    ...Object.fromEntries(quiet.map((name) => [name, () => undefined])),
    notify: (words: string, type?: string) => { notices.push(words); if (type === "error") errors.push(words); },
    setWidget: (key: string, lines: unknown) => { widgets.set(key, Array.isArray(lines) ? lines : undefined); },
  };
  // As the box binds it: RPC, where pi-background does not hold the turn for its jobs.
  await session.bindExtensions({ uiContext: ui, mode: "rpc" } as never);
  const close = async (): Promise<void> => { await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as never); session.dispose(); };
  return { session, faux, home, cwd, person, notices, errors, widgets, close };
}

type Message = { readonly role: string; readonly customType?: string; readonly content?: unknown; readonly details?: unknown; readonly toolName?: string; readonly isError?: boolean };
export const messages = (session: { readonly messages: readonly unknown[] }): readonly Message[] => session.messages as readonly Message[];
export const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join("") : "";
