import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ModelProvider, SessionModels, type ModelId, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ThingRecords } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
  BACKGROUND_CONTEXT as c,
  ThingKindsView,
  Workspace,
  isChordError,
  type MessageParam,
  until,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ids, owner, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Gateway } from "../contract.ts";
import { startLiteLLMServer } from "./test-server.ts";

function localizedRefusal(error: unknown, key: string, params: MessageParam[] = []) {
  assert(isChordError(error, "invalid"));
  assert.equal(error.reason, "args");
  assert.deepEqual(error.details, {
    message: { namespace: "local.litellm", key, params },
  });
  return true;
}

test("LiteLLM provider on a real isolated Pi Roam server", async (t) => {
  const firstKey = "fixture-server-key-one-DO-NOT-USE";
  const rotatedKey = "fixture-server-key-two-DO-NOT-USE";
  const rejectedKey = "fixture-denied-key-DO-NOT-USE";
  let key = firstKey;
  let id = "demo";
  let failed: "outage" | "empty" | undefined;
  const proxy = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(403).end(JSON.stringify({ diagnostic: req.headers.authorization }));
      return;
    }
    if (failed === "outage") {
      res.writeHead(503).end(JSON.stringify({ diagnostic: req.headers.authorization }));
      return;
    }
    if (failed === "empty") {
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    if (req.url === "/model_group/info") {
      res.end(
        JSON.stringify({
          data: [
            { model_group: id, supported_reasoning_efforts: ["max", "none", "low", "medium"] },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v2/user/info") {
      res.end(
        JSON.stringify({
          spend: 4,
          max_budget: 100,
          email: "private@example.test",
          keys: ["private"],
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        data: [
          {
            model_name: id,
            model_info: {
              mode: "chat",
              litellm_provider: "openai",
              supports_vision: true,
              supports_reasoning: true,
              max_input_tokens: 42424,
              max_output_tokens: 38000,
              max_tokens: 1000,
            },
          },
        ],
      }),
    );
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
  });
  const addr = proxy.address();
  assert(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port;
  let server = await startLiteLLMServer(t);
  t.after(() => server.close(c));
  const store = await thingsStore(server.host, c);
  const principal = await owner(server, c);
  const workspace = store.pi;
  const thing = await server.host.root(async (ctx) => {
    const place = await ctx.get(Workspace, { workspace });
    const kinds = await ctx.get(ThingKindsView, {});
    assert(place.makes?.value.includes(Gateway.name));
    assert.equal(kinds.kinds.value[Gateway.name]?.implements, ModelProvider.name);
    await assert.rejects(place.makeThing!({
      kind: Gateway.name, name: "Invalid", input: { url: "http://example.test" },
    }, ctx), (error) => {
      assert.match(String(error), /Use an HTTPS LiteLLM URL/);
      return localizedRefusal(error, "errorInvalidUrl");
    });
    return (await place.makeThing!({
      kind: Gateway.name, name: "Demo", input: { url: url + "/v1/" },
    }, ctx)).thing;
  }, c, { principal });
  const definition = (model: string) => server.host.root(async (ctx) => {
    const listed = await ctx.get(SessionModels, { workspace, agents: "new" });
    const provider = thing as ProviderId;
    await until(listed.complete, (complete) => complete, ctx);
    return listed.definition!({ provider, model: model as ModelId }, ctx);
  }, c);
  const checkSecret = (expected: string) => server.host.root(async (ctx) => {
    const records = await ctx.get(ThingRecords, {});
    const page = await records.records.ofThing.page({ owner: ids.plugin("pi.secrets"), thing }, 2, ctx);
    assert.equal(page.items.length, 1);
    const token = page.items[0].token;
    assert(token && token !== expected);
    const secrets = await ctx.get(Secrets, {});
    const matches = await withSecret(secrets, { thing, token }, (bytes) =>
      new TextDecoder().decode(bytes) === expected, ctx);
    assert(matches, "the secret bound under the opaque token is the active fixture key");
    return token;
  }, c);
  const check = async (first: boolean) =>
    server.host.root(
      async (ctx) => {
        const ref = await ctx.get(
          Gateway.contract,
          { workspace, thing },
          { readyTimeout: 3000 },
        );
        assert.equal(ref.endpoint.value, url);
        if (first) {
          await assert.rejects(ref.budget!({}, ctx), (error) =>
            localizedRefusal(error, "errorConnect"));
          await ref.connect!({ key: firstKey }, ctx);
        } else {
          const previous = await ref.models.watch(ctx);
          assert.equal(previous.value.rows[0]?.model, "demo");
          assert.equal(previous.value.rows[0]?.name, "Custom");
          assert.equal(previous.value.rows[0]?.contextWindow, 32000);
          await previous.stop();
          await ref.refreshModels!({}, ctx);
        }
        assert.deepEqual(await ref.budget!({}, ctx), {
          kind: "ok",
          spend: 4,
          max: 100,
        });
        const raw = ref.modelDetails.value[0].raw;
        assert.equal(raw.id, id);
        assert.equal(raw.vendor, "openai");
        assert.deepEqual(raw.efforts, ["none", "low", "medium", "max"]);
        assert.equal(raw.vision, true);
        assert.equal(raw.api, "openai-completions");
        assert.equal(raw.maxTokens, 38000);
        await assert.rejects(ref.connect!({ key: rejectedKey }, ctx), (error) => {
          assert.match(String(error), /access denied/);
          assert(!String(error).includes(rejectedKey));
          return localizedRefusal(error, "errorAccessDenied");
        });
        if (first) {
          const token = await checkSecret(firstKey);
          key = rotatedKey;
          await ref.connect!({ key: rotatedKey }, ctx);
          assert.notEqual(await checkSecret(rotatedKey), token);
        } else {
          await checkSecret(rotatedKey);
        }
        assert.deepEqual(await ref.budget!({}, ctx), {
          kind: "ok",
          spend: 4,
          max: 100,
        });
        assert.equal(ref.interval.value, first ? "6h" : "manual");
        if (first) await ref.setInterval!({ interval: "manual" }, ctx);
        else
          assert.deepEqual(ref.changes.value, {
            added: ["another"],
            removed: ["demo"],
          });
        const models = await ref.models.watch(ctx);
        try {
          assert.equal(models.value.rows[0]?.model, id);
          assert.equal(models.value.rows[0]?.contextWindow, 42424);
          assert.deepEqual(models.value.rows[0]?.thinkingLevels, ["off", "low", "medium", "max"]);
          const initial = await definition(id);
          assert.deepEqual(initial, {
            id, name: id, api: "openai-completions", provider: "litellm",
            baseUrl: url + "/v1", input: ["text", "image"], reasoning: true,
            contextWindow: 42424, maxTokens: 38000,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            thinkingLevelMap: { off: "none", minimal: null, high: null, xhigh: null, max: "max" },
          });
          assert.equal(ref.info.value.status, "signedIn");
          assert(!ref.authorize);
          await assert.rejects(
            ref.customize!({ id, contextWindow: 10, maxTokens: 20 }, ctx),
            (error) => localizedRefusal(error, "errorOutputContext"),
          );
          await ref.customize!(
            { id, alias: "Custom", contextWindow: 32000, reasoning: false },
            ctx,
          );
          await ref.visibility!({ ids: [id], hidden: true }, ctx);
          await until(ref.models, (x) => x.rows.length === 0, ctx);
          assert.equal(ref.modelDetails.value[0].raw.contextWindow, 42424);
          assert.equal(ref.modelDetails.value[0].preference?.hidden, true);
          await assert.rejects(definition(id));
          await ref.visibility!({ ids: [id], hidden: false }, ctx);
          await ref.refreshModels!({}, ctx);
          const shown = await until(
            ref.models,
            (x) => x.rows[0]?.name === "Custom",
            ctx,
          );
          assert.equal(shown.rows[0]?.model, id);
          assert.equal(shown.rows[0]?.name, "Custom");
          assert.equal(shown.rows[0]?.contextWindow, 32000);
          assert.deepEqual(shown.rows[0]?.thinkingLevels, ["off"]);
          const { thinkingLevelMap: _restricted, ...plain } = initial as Record<string, unknown>;
          assert.deepEqual(await definition(id), {
            ...plain, name: "Custom", contextWindow: 32000, maxTokens: 32000,
            reasoning: false,
          });
          if (!first) {
            await ref.customize!({ id }, ctx);
            await until(ref.models, (x) => x.rows[0]?.name === id, ctx);
          }
          const retained = models.value.rows;
          const refreshed = ref.modelsRefreshedAt.value;
          for (const [failure, message] of [["outage", /HTTP 503/], ["empty", /No chat models/]] as const) {
            failed = failure;
            await assert.rejects(ref.refreshModels!({}, ctx), (error) => {
              assert.match(String(error), message);
              assert(!String(error).includes(rotatedKey));
              return failure === "outage"
                ? localizedRefusal(error, "errorDiscoveryHttp", ["503"])
                : localizedRefusal(error, "errorNoChatModels");
            });
            assert.deepEqual(models.value.rows, retained);
            assert.deepEqual(ref.modelsRefreshedAt.value, refreshed);
          }
          failed = undefined;
          if (first) {
            // Make the last catalog stale without advancing the SDK's real timers.
            t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
            try {
              failed = "outage";
              await ref.setInterval!({ interval: "15m" }, ctx);
              await until(ref.syncFailed, (failed) => failed, withAbortSignal(AbortSignal.timeout(6000), ctx));
              assert.deepEqual(models.value.rows, retained);
              assert.deepEqual(ref.modelsRefreshedAt.value, refreshed);
              await ref.setInterval!({ interval: "manual" }, ctx);
              failed = undefined;
              await ref.refreshModels!({}, ctx);
              assert.equal(ref.syncFailed.value, false);
            } finally {
              t.mock.timers.reset();
            }
          }
        } finally {
          await models.stop();
        }
      },
      c,
      { principal },
    );
  // An isolated Pi seeds its vault asynchronously on first boot.
  for (let attempt = 0; ; attempt++) {
    try {
      await check(true);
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
  server = await server.restart(c);
  id = "another";
  await check(false);
  assert.deepEqual(server.errors, []);
  for (const entry of await readdir(server.dataDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const bytes = await readFile(join(entry.parentPath, entry.name));
    for (const fixture of [firstKey, rotatedKey, rejectedKey]) {
      assert(!bytes.includes(fixture), `plaintext fixture key leaked into ${entry.name}`);
    }
  }
});
