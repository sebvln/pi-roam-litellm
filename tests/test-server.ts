import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { BACKGROUND_CONTEXT as c } from "@earendil-works/pi-roam/v1";
import { testServer } from "@earendil-works/pi-roam/v1/testing";

// The npm SDK is nested under this checkout's node_modules. In that layout the
// plugin builder treats published contracts as files of the plugin's own
// node_modules, not copies from the host API. Run the normal plugins fixture
// with those source roots separate, just as on an installed Pi.
export async function stageLiteLLMPlugin(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "pi-roam-litellm-plugin-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of [
    "contract.ts", "package.json", "plugin.json", "plugin.ts", "server.ts",
    "worker.ts", "web.tsx", "src",
  ]) {
    await cp(new URL(`../${name}`, import.meta.url), join(root, name), {
      recursive: true,
    });
  }
  return root;
}

export async function startLiteLLMServer(t: TestContext) {
  return testServer({ plugins: [await stageLiteLLMPlugin(t)] }, c);
}
