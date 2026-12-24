import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { loadPackage, scratch } from "./pi.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifest = (): Record<string, any> => JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

it("the pinned pi loads the one skill named for the package, its one extension and its templates", async () => {
  const { loader, extensions, errors } = await loadPackage(ROOT);
  expect(errors).toEqual([]);
  expect(extensions.map((one) => one.path)).toEqual([join(ROOT, "extensions", "background-cards.ts")]);
  const skills = loader.getSkills();
  expect(skills.diagnostics).toEqual([]);
  expect(skills.skills.map((skill) => [skill.name, skill.filePath])).toEqual([["cx-background", join(ROOT, "skills", "cx-background", "SKILL.md")]]);
  expect(Object.keys(manifest()["comchatx"]["skills"])).toEqual(["cx-background"]);
  // Try it puts a template's description in the box, in Chinese from the `comchatx` field: it is the template's own sentence, which `/<name>` sends.
  const { prompts, diagnostics: unread } = loader.getPrompts();
  expect(unread).toEqual([]);
  expect(prompts.map((prompt) => prompt.name).sort()).toEqual(Object.keys(manifest().comchatx.prompts).sort());
  for (const prompt of prompts) {
    expect(prompt.content.trim(), prompt.name).toBe(`${prompt.description} $@`);
    expect(manifest().comchatx.prompts[prompt.name]?.zh, prompt.name).toMatch(/[一-鿿]/);
  }
});

it("is @comchatx/cx-background, and its skill says how it installs, that it needs pi-background, and how cx tells it is not installed", async () => {
  expect([manifest()["name"], manifest()["repository"]["url"]]).toEqual(["@comchatx/cx-background", "git+https://github.com/comchatx/cx-background.git"]);
  const { loader } = await loadPackage(ROOT);
  const [skill] = loader.getSkills().skills;
  expect(skill!.description).toContain("`pi install -l npm:@comchatx/cx-background` run in /tenant (without -l it is gone at cx's computer's next start)");
  expect(skill!.description).toContain("cx-background needs `pi-background`: where no `bg_run` tool is there, it is not installed");
});

it("names pi-background and cx-schedule as required, carries no copy of either, declares no page, and ships its extension, skill, templates and READMEs", () => {
  expect(manifest()["comchatx"]["builds"]).toEqual(["pi-background", "@comchatx/cx-schedule"]);
  expect(manifest()["comchatx"]["board"]).toBeUndefined();
  expect(manifest()["dependencies"]).toBeUndefined();
  expect(manifest()["bundleDependencies"]).toBeUndefined();
  expect(manifest()["pi"]).toEqual({ extensions: ["./extensions/background-cards.ts"], skills: ["./skills"], prompts: ["./prompts"] });
  // The version the tests pin is the version whose English the extension reads.
  expect(manifest()["devDependencies"]["pi-background"]).toBe("0.4.10");
  const out = scratch();
  const answer = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts", "--pack-destination", out], { cwd: ROOT, encoding: "utf8" })) as { files: { path: string }[] }[] | Record<string, { files: { path: string }[] }>;
  const [packed] = Array.isArray(answer) ? answer : Object.values(answer);
  expect(packed!.files.map((file) => file.path).sort()).toEqual(["LICENSE", "README.md", "README.zh-CN.md", "extensions/background-cards.ts", "package.json", ...readdirSync(join(ROOT, "prompts")).map((file) => `prompts/${file}`), "skills/cx-background/SKILL.md"].sort());
}, 60_000);

it("heads its two notices and pi-background's end report, by the customType pi records each under", () => {
  expect(Object.keys(manifest()["comchatx"]["notices"]).sort()).toEqual(["background-job", "cx-background.limit", "cx-background.lost"]);
  const source = readFileSync(join(ROOT, "extensions", "background-cards.ts"), "utf8");
  expect(source).toContain('customType: "cx-background.lost"');
  expect(source).toContain('customType: "cx-background.limit"');
});

it("writes its rows in the board's tab background-tasks, the folder cx-schedule declares and draws as 后台任务 / Background tasks", () => {
  expect(readFileSync(join(ROOT, "extensions", "background-cards.ts"), "utf8")).toContain('export const TAB = "background-tasks";');
});
