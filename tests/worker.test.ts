import { normalizeContext } from "@earendil-works/pi-ai";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { provider } from "../worker.ts";
import { toModel } from "../src/mapping.ts";
import { fromV1Models } from "../src/discover.ts";

for (const [api, path] of [
  ["anthropic-messages", "messages"],
  ["openai-responses", "responses"],
  ["openai-completions", "chat/completions"],
] as const) {
  test(api + " sends model and key to the configured gateway", async (t) => {
    const seen: unknown[] = [];
    const proxy = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      seen.push([
        req.url?.split("?")[0],
        req.headers["x-api-key"] ??
          req.headers.authorization?.replace(/^Bearer /, ""),
        JSON.parse(body).model,
        JSON.parse(body).reasoning?.effort,
      ]);
      // Terminate after transport verification, without simulating generated tokens.
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: { message: "test end" } }));
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    t.after(() => {
      proxy.close();
    });
    const addr = proxy.address();
    assert(addr && typeof addr !== "string");
    const root = "http://127.0.0.1:" + addr.port + "/gateway";
    const model = toModel(root, {
      ...fromV1Models(["demo"])[0],
      api,
      ...(api === "openai-responses"
        ? { reasoning: true, efforts: ["low", "medium"] }
        : {}),
    });
    const result = await provider()
      .streamSimple(
        model,
        normalizeContext({
          messages: [{ role: "user", timestamp: 1, content: "test" }],
        }),
        {
          ...(api === "openai-responses" ? { reasoning: "high" as const } : {}),
          apiKey: "example",
          signal: AbortSignal.timeout(6000),
        },
      )
      .result();
    assert.deepEqual(
      seen,
      [
        [
          "/gateway/v1/" + path,
          "example",
          "demo",
          api === "openai-responses" ? "medium" : undefined,
        ],
      ],
      result.errorMessage,
    );
  });
}

test("Chat Completions delivers a streamed tool call", async (t) => {
  let sentName = "";
  const proxy = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    sentName = JSON.parse(body).tools?.[0]?.function?.name;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const emit = (delta: object, finish_reason: string | null = null) =>
      res.write(
        "data: " +
          JSON.stringify({
            id: "chatcmpl-demo",
            model: "demo",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n",
      );
    emit({
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: "call_1",
          type: "function",
          function: { name: "lookup", arguments: '{"city":' },
        },
      ],
    });
    emit({ tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] });
    emit({}, "tool_calls");
    res.end("data: [DONE]\n\n");
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
  });
  const addr = proxy.address();
  assert(addr && typeof addr !== "string");
  const model = toModel(
    "http://127.0.0.1:" + addr.port,
    fromV1Models(["demo"])[0],
  );
  const result = await provider()
    .streamSimple(
      model,
      normalizeContext({
        messages: [{ role: "user", timestamp: 1, content: "Paris" }],
        tools: [
          {
            name: "lookup",
            description: "Lookup city",
            parameters: {
              type: "object",
              properties: { city: { type: "string" } },
            },
          },
        ],
      }),
      { apiKey: "example", signal: AbortSignal.timeout(6000) },
    )
    .result();
  assert.equal(sentName, "lookup", result.errorMessage);
  const call = result.content.find((part) => part.type === "toolCall");
  assert.equal(call?.name, "lookup");
  assert.deepEqual(call?.arguments, { city: "Paris" });
});

test("Chat Completions sends advertised efforts and redacts echoed key errors", async (t) => {
  const key = "fixture-worker-key-DO-NOT-USE";
  const efforts: unknown[] = [];
  const proxy = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    efforts.push(JSON.parse(body).reasoning_effort);
    res.writeHead(400, { "Content-Type": "application/json" }).end(
      JSON.stringify({ error: { message: `fixture rejection: ${req.headers.authorization}` } }),
    );
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => proxy.close());
  const addr = proxy.address();
  assert(addr && typeof addr !== "string");
  const model = toModel(`http://127.0.0.1:${addr.port}`, {
    ...fromV1Models(["demo"])[0],
    reasoning: true,
    efforts: ["none", "low", "xhigh", "max"],
  });
  const p = provider();
  const context = normalizeContext({
    messages: [{ role: "user", timestamp: 1, content: "test" }],
  });
  for (const reasoning of [undefined, "medium", "max"] as const) {
    const stream = p.streamSimple(model, context, {
      reasoning,
      apiKey: key,
      signal: AbortSignal.timeout(6000),
    });
    for await (const event of stream) {
      if (event.type !== "error") continue;
      assert(!JSON.stringify(event).includes(key));
    }
    const result = await stream.result();
    assert.equal(result.stopReason, "error");
    assert.match(result.errorMessage ?? "", /fixture rejection: Bearer \[redacted\]/);
    assert(!JSON.stringify(result).includes(key));
  }
  assert.deepEqual(efforts, ["none", "xhigh", "max"]);
});

test("Anthropic Messages never follows a redirect with the gateway key", async (t) => {
  const paths: (string | undefined)[] = [];
  const proxy = createServer((req, res) => {
    paths.push(req.url?.split("?")[0]);
    res.writeHead(req.url?.startsWith("/v1/messages") ? 307 : 400, {
      Location: "/must-not-follow",
    }).end();
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => proxy.close());
  const addr = proxy.address();
  assert(addr && typeof addr !== "string");
  const model = toModel(`http://127.0.0.1:${addr.port}`, {
    ...fromV1Models(["demo"])[0],
    api: "anthropic-messages",
  });
  const result = await provider().streamSimple(model, normalizeContext({
    messages: [{ role: "user", timestamp: 1, content: "test" }],
  }), {
    apiKey: "fixture-redirect-key-DO-NOT-USE",
    maxRetries: 0,
    signal: AbortSignal.timeout(6000),
  }).result();
  assert.equal(result.stopReason, "error");
  assert.deepEqual(paths, ["/v1/messages"]);
});
