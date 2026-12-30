import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { BACKGROUND_CONTEXT as c } from "@earendil-works/pi-roam/v1";
import {
  modelProviderCases,
  person,
  ids,
  owner,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { Gateway } from "../contract.ts";
import { startLiteLLMServer } from "./test-server.ts";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";

modelProviderCases("LiteLLM", async (t) => {
  const proxy = createServer((_req, res) =>
    res.end(JSON.stringify({ data: [{ model_name: "demo" }] })),
  );
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
  });
  const addr = proxy.address();
  if (!addr || typeof addr === "string") throw new Error("Missing address");
  const url = "http://127.0.0.1:" + addr.port;
  const server = await startLiteLLMServer(t);
  t.after(() => server.close(c));
  const store = await thingsStore(server.host, c);
  const maker = await owner(server, c);
  const workspace = store.pi;
  const reader = await person(
    server,
    { name: "Viewer", in: [workspace], role: "viewer" },
    c,
  );
  const outsider = await person(server, { name: "Outside" }, c);
  const session = ids.session("litellm-test");
  const by = { kind: "person" as const, person: maker.person };
  await store.setRole(
    {
      workspace,
      party: { kind: "agent", session },
      role: "viewer",
      source: { kind: "manual" },
      by,
    },
    c,
  );
  const thing = await store.make(
    { kind: Gateway.name, workspace, name: "Demo", input: { url }, by },
    c,
  );
  await server.host.root(
    async (ctx) => {
      const ref = await ctx.get(
        Gateway.contract,
        { workspace, thing },
        { readyTimeout: 3000 },
      );
      for (let attempt = 0; ; attempt++) {
        try {
          await ref.connect!({ key: "example" }, ctx);
          break;
        } catch (error) {
          if (
            (error as { code?: string }).code !== "pi.secrets.vault-failed" ||
            attempt >= 30
          )
            throw error;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    },
    c,
    { principal: maker },
  );
  for (const principal of [reader, { kind: "worker" as const, session }]) {
    await server.host.root(
      async (ctx) => {
        const ref = await ctx.get(
          Gateway.contract,
          { workspace, thing },
          { readyTimeout: 3000 },
        );
        assert.equal(ref.budget, undefined);
        assert.equal(ref.setInterval, undefined);
        assert.equal(ref.customize, undefined);
        assert.equal(ref.visibility, undefined);
        assert.equal(ref.connect, undefined);
      },
      c,
      { principal },
    );
  }
  return {
    host: server.host,
    Kind: Gateway,
    provider: thing as ProviderId,
    maker,
    reader,
    outsider,
    agent: { kind: "worker", session },
    workspace,
  };
});
