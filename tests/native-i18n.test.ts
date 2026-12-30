// Full page: the plugin is reached through the actual Settings app and uses the
// signed-in person's native language preference, not a component test's locale.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as c } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, type Browser, DESKTOP, openPage, owner, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Gateway } from "../contract.ts";
import { stageLiteLLMPlugin } from "./test-server.ts";

const GOOD_KEY = "fixture-native-key-do-not-use";
const DENIED_KEY = "fixture-native-denied-do-not-use";
const OUTAGE_KEY = "fixture-native-outage-do-not-use";
const PRIVATE_BODY = "private synthetic LiteLLM upstream diagnostic";
const MODEL = "fixture-model";
const CONTEXT = 42424;
const SPEND = 1234.56;
const LIMIT = 1500;
const RESET = "2027-01-15T13:45:00.000Z";

async function mockGateway(t: TestContext) {
  const requests: { path: string; status: number }[] = [];
  const proxy = createServer((req, res) => {
    const path = req.url ?? "";
    const auth = req.headers.authorization;
    const send = (status: number, body: unknown) => {
      requests.push({ path, status });
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    };
    if (auth === `Bearer ${DENIED_KEY}` || auth === `Bearer ${OUTAGE_KEY}`) {
      send(auth === `Bearer ${DENIED_KEY}` ? 403 : 503, { diagnostic: PRIVATE_BODY, auth });
    } else if (auth !== `Bearer ${GOOD_KEY}` || req.method !== "GET") {
      send(401, {});
    } else if (path === "/model/info") {
      send(200, { data: [{ model_name: MODEL, model_info: {
        mode: "chat", litellm_provider: "openai", max_input_tokens: CONTEXT, max_output_tokens: 8000,
        input_cost_per_token: 0.00000125, output_cost_per_token: 0.0000025,
      } }] });
    } else if (path === "/v2/user/info") {
      send(200, { spend: SPEND, max_budget: LIMIT, budget_reset_at: RESET });
    } else {
      send(404, {});
    }
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    if (!proxy.listening) return resolve();
    proxy.close((error) => error ? reject(error) : resolve());
    proxy.closeAllConnections();
  }));
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  assert(address && typeof address !== "string");
  return { origin: `http://127.0.0.1:${address.port}`, requests };
}

const $ = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const visible = (el: string) => `${el}?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`;
const MAKE = '[data-things-make-step="local.litellm.gateway"]';
const GO = `${MAKE} [data-things-make-go]`;
const SETTINGS = '[data-things-thing-settings]:not([data-drawing])';
const KEY = `${SETTINGS} input[type="password"]`;
const CONNECT = `${SETTINGS} form:has(input[type="password"]) button`;
const CATALOG = '[data-things-row-sheet][data-open]';
const SEARCH = `${CATALOG} input[type="search"]`;

function waitText(browser: Browser, selector: string, text: string) {
  return browser.wait(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(el =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.innerText.trim() === ${JSON.stringify(text)})`);
}

// The plugin controls don't have test-only IDs: find the particular visible
// button or details opener by its words, then send a real Browser mouse click.
async function clickText(browser: Browser, selector: string, text: string) {
  const find = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    el.innerText.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)})`;
  await browser.wait(find);
  const path = await browser.evaluate<string>(`(() => {
    const parts = [];
    for (let el = ${find}; el && el !== document.body; el = el.parentElement) {
      parts.unshift(el.localName + ':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')');
    }
    return 'body > ' + parts.join(' > ');
  })()`);
  await browser.click(path);
}

async function pickLanguage(browser: Browser, language: "en" | "fr" | "de" | "de-CH") {
  const preferences = '[data-things-account-row="preferences"]';
  const picker = '[data-preferences] [data-preference-choice$="language"]';
  const choice = `[data-open] [data-pick-option="${language}"]`;
  await browser.click(preferences);
  await browser.click(picker);
  await browser.wait(visible($(choice)));
  if (language === "en") {
    const offered = await browser.evaluate<string[]>(`Array.from(document.querySelectorAll('[data-open] [data-pick-option]'),
      el => el.getAttribute('data-pick-option'))`);
    // Other built-in catalogs can add options; the plugin must contribute these.
    for (const locale of ["en", "fr", "de", "de-AT", "de-CH", "it", "pl", "es", "pt", "nl", "bg"]) {
      assert(offered.includes(locale), `Missing native language option: ${locale}`);
    }
  }
  const label = (await browser.text(choice)).trim();
  await browser.click(choice);
  // Wait for the chosen value as echoed back by the real personal preference.
  await browser.wait(`!(${visible($(choice))}) && ${$(picker)}?.innerText.trim().endsWith(${JSON.stringify(label)})`);
  await browser.escape();
  await browser.wait(`!${$(picker)}`);
}

async function openMake(browser: Browser, urlLabel: string, missing: string, groupLabel?: string) {
  await browser.click('[data-things-new-here]');
  const group = '[data-things-interface="pi.providers.model-provider"]';
  if (groupLabel) {
    await browser.wait(visible($(group)));
    assert.equal((await browser.text(group)).trim(), groupLabel);
  }
  await browser.click(group);
  const kind = '[data-things-interface-step] [data-things-make="local.litellm.gateway"]';
  await browser.click(kind);
  const missingLine = `${MAKE} [data-things-make-missing="form"]`;
  await browser.wait(visible($(missingLine)));
  assert.equal((await browser.text(missingLine)).trim(), missing);
  assert.equal(await browser.evaluate(`${$(`${MAKE} input[type="url"]`)}.labels[0].innerText.trim()`), urlLabel);
  assert.equal(await browser.evaluate(`${$(GO)}.disabled`), true);
}

async function openCatalog(browser: Browser, models: string, search: string) {
  await clickText(browser, `${SETTINGS} button`, `${models} 1`);
  await browser.wait(visible($(SEARCH)));
  assert.equal(await browser.evaluate(`${$(SEARCH)}.placeholder`), search);
  await clickText(browser, `${CATALOG} details > summary`, MODEL);
}

async function expectFormatting(browser: Browser, locale: string, tokenUnit: string, resetLabel: string) {
  const expected = await browser.evaluate<{ tokens: string; totals: string; reset: string }>(`(() => {
    const locale = ${JSON.stringify(locale)};
    const usd = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' });
    const time = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' });
    return {
      tokens: new Intl.NumberFormat(locale).format(${CONTEXT}),
      totals: usd.format(${SPEND}) + ' / ' + usd.format(${LIMIT}),
      reset: time.format(new Date(${JSON.stringify(RESET)})),
    };
  })()`);
  await waitText(browser, `${SETTINGS} section small`, `${resetLabel} ${expected.reset}`);
  await waitText(browser, `${SETTINGS} section div`, expected.totals);
  await waitText(browser, `${CATALOG} details dl dd`, `${expected.tokens} ${tokenUnit}`);
}

async function submitKey(browser: Browser, key: string, button: string) {
  await waitText(browser, CONNECT, button);
  await browser.type(KEY, key);
  await browser.click(CONNECT);
}

async function replaceText(browser: Browser, selector: string, value: string) {
  await browser.click(selector);
  await browser.evaluate(`${$(selector)}.select()`);
  await browser.call("Input.insertText", { text: value });
}

// Browser renders nested console objects as just `Object`. Preserve the
// structured diagnostic so we can distinguish the exact SDK's intentional
// German fallback from plugin translation failures and all other errors.
async function recordFallbackDetails(browser: Browser) {
  await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: `
    const reportChordError = console.error.bind(console);
    console.error = (...args) => {
      if (args[0] === 'chord page:' && args[1]?.kind === 'messages' && args[1]?.report?.kind === 'fallback') {
        reportChordError(args[0], JSON.stringify(args[1]));
      } else {
        reportChordError(...args);
      }
    };
  ` });
}

function coreSwissFallback(error: string) {
  const prefix = 'chord page: {"kind":"messages","report":';
  if (!error.startsWith(prefix)) return false;
  const { report } = JSON.parse(error.slice("chord page: ".length));
  // Only built-in Pi Roam catalogs (pi.*); LiteLLM's namespace is local.litellm.
  return report.kind === "fallback" && /^pi\./.test(report.namespace)
    && report.locale === "de-CH" && report.used === "de";
}

test("native LiteLLM creation, settings, and catalog follow the person's saved locale", { skip: BROWSER_SKIP, timeout: 120_000 }, async (t) => {
  const fixture = await mockGateway(t);
  const root = await stageLiteLLMPlugin(t);
  const page = await openPage({ plugins: [root], as: owner, viewport: DESKTOP,
    ownServer: "create a fixture provider and save the owner's language preference" }, c);
  const { browser } = page;
  try {
    await recordFallbackDetails(browser);
    const store = await thingsStore(page.server.host, c);
    const { pi } = store;
    const piSettings = `/w/${pi}/settings`;
    await page.open(piSettings);
    await pickLanguage(browser, "en");
    await openMake(browser, "LiteLLM gateway URL", "An HTTPS LiteLLM proxy URL is required (HTTP is allowed on loopback).", "Model provider");
    await browser.type(`${MAKE} input[type="url"]`, `${fixture.origin}/v1/`);
    await browser.click(GO);
    await browser.wait(visible($(KEY)));
    await waitText(browser, `${SETTINGS} strong`, fixture.origin);
    await waitText(browser, `${SETTINGS} label:has(input[type="password"])`, "LiteLLM API key");
    const providerSettings = await browser.evaluate<string>('location.pathname + location.search');
    assert.notEqual(providerSettings, piSettings);
    await submitKey(browser, GOOD_KEY, "Connect and load models");
    await waitText(browser, `${SETTINGS} section strong`, "User budget");
    await openCatalog(browser, "Models", "Search for a model…");
    await expectFormatting(browser, "en", "tokens", "Resets:");
    assert.deepEqual(fixture.requests.filter(({ path }) => path === "/model/info"), [{ path: "/model/info", status: 200 }]);
    assert(fixture.requests.some(({ path, status }) => path === "/v2/user/info" && status === 200));

    await page.open(piSettings);
    await pickLanguage(browser, "fr");
    await openMake(browser, "URL de la passerelle LiteLLM", "Une URL HTTPS de la passerelle LiteLLM est requise (HTTP est autorisé en local).");
    await page.open(providerSettings);
    await waitText(browser, `${SETTINGS} label:has(input[type="password"])`, "Clé API LiteLLM");
    await submitKey(browser, DENIED_KEY, "Remplacer la clé");
    const error = `${SETTINGS} [data-error-line]`;
    await waitText(browser, error, "LiteLLM : accès refusé. Vérifiez la clé et ses autorisations.");
    assert.deepEqual(fixture.requests.filter(({ status }) => status === 403), [
      { path: "/model/info", status: 403 }, { path: "/v1/models", status: 403 },
    ]);
    await submitKey(browser, OUTAGE_KEY, "Remplacer la clé");
    await waitText(browser, error, "Récupération des modèles LiteLLM : HTTP 503");
    assert.deepEqual(fixture.requests.filter(({ status }) => status === 503), [{ path: "/model/info", status: 503 }]);
    const body = await browser.text(SETTINGS);
    for (const secret of [DENIED_KEY, OUTAGE_KEY, GOOD_KEY, PRIVATE_BODY]) assert(!body.includes(secret));
    await openCatalog(browser, "Modèles", "Rechercher un modèle…");
    await expectFormatting(browser, "fr", "jetons", "Réinitialisation :");
    await clickText(browser, `${CATALOG} label:has(input[type="checkbox"])`, "Regex");
    await browser.type(SEARCH, "[broken");
    await waitText(browser, `${CATALOG} small`, "Expression non valide. Utiliser une regex simple, sans groupes ni accolades et avec deux quantificateurs maximum.");

    await page.open(piSettings);
    await pickLanguage(browser, "de-CH");
    await openMake(browser, "URL des LiteLLM-Gateways", "Für den LiteLLM-Proxy ist eine HTTPS-URL erforderlich (HTTP ist ausschliesslich über Loopback zulässig).");
    await page.open(providerSettings);
    await waitText(browser, `${SETTINGS} label:has(input[type="password"])`, "LiteLLM-API-Schlüssel");
    await openCatalog(browser, "Modelle", "Modell suchen…");
    await expectFormatting(browser, "de-CH", "Token", "Wird zurückgesetzt:");
    await clickText(browser, `${CATALOG} details[open] details > summary`, "Anpassen");
    await browser.type(`${CATALOG} input[name="maxTokens"]`, String(CONTEXT + 1));
    await clickText(browser, `${CATALOG} form button`, "Speichern");
    await waitText(browser, `${CATALOG} form [role="status"]`, "Die maximale Ausgabe ist grösser als das Kontextfenster.");

    // Reproduce the report with standard German selected in Pi, not de-CH
    // (which uses a dot decimal), while Chromium itself stays in en-US.
    await browser.call("Emulation.setLocaleOverride", { locale: "en_US" });
    await browser.call("Emulation.setUserAgentOverride", {
      userAgent: await browser.evaluate<string>("navigator.userAgent"), acceptLanguage: "en-US",
    });
    await page.open(piSettings);
    await pickLanguage(browser, "de");
    await page.open(providerSettings);
    assert.equal(await browser.evaluate("navigator.language"), "en-US");
    await openCatalog(browser, "Modelle", "Modell suchen…");
    const customize = `${CATALOG} details[open] details > summary`;
    await clickText(browser, customize, "Anpassen");
    const max = `${CATALOG} input[name="maxTokens"]`;
    const rate = `${CATALOG} input[name="input"]`;
    const status = `${CATALOG} form [role="status"]`;
    for (const [field, placeholder, display] of [
      [max, "8000", "Maximale Ausgabe (8.000)"],
      [rate, "1,25", "Eingabe · USD / 1 Mio. Token (1,25)"],
    ]) {
      await browser.wait(visible($(field)));
      assert.equal(await browser.evaluate(`${$(field)}.type`), "text");
      assert.equal(await browser.evaluate(`${$(field)}.placeholder`), placeholder);
      assert.equal(await browser.evaluate(`${$(field)}.labels[0].innerText.replace(/\\s+/g, ' ').trim()`), display);
    }

    const provider = (await store.placesIn(pi, c)).find(({ kind }) => kind === Gateway.name);
    assert(provider, "the gateway created in the native UI exists");
    const preference = () => page.server.host.root(async (ctx) => {
      const ref = await ctx.get(Gateway.contract, { workspace: pi, thing: provider.thing });
      const detail = ref.modelDetails.value.find(({ raw }) => raw.id === MODEL);
      assert(detail);
      return detail.preference;
    }, c, { principal: page.as });
    const save = () => clickText(browser, `${CATALOG} form button`, "Speichern");
    const reject = async (field: string, text: string) => {
      await replaceText(browser, field, text);
      assert.equal(await browser.evaluate(`${$(field)}.value`), text);
      await save();
      await browser.wait(`${$(field)}.getAttribute('aria-invalid') === 'true' &&
        ${visible($(status))} && ${$(status)}.innerText.startsWith('Ungültiger Wert für ')`);
      assert.equal(await browser.evaluate(`${$(field)}.value`), text, "rejected text remains editable");
      assert.equal(await preference(), undefined, `submitting ${text} must not persist any overrides`);
    };
    // Leave another field valid so even a partial save causes the test to fail.
    await browser.type(rate, "1,25");
    await reject(max, "8.000");
    await replaceText(browser, max, "8000");
    for (const text of ["1.250", "1.234,56", "1 234,56", "1,234.56", "1.25"]) await reject(rate, text);

    await replaceText(browser, rate, "1,25");
    await save();
    await waitText(browser, status, "Gespeichert");
    assert.deepEqual(await preference(), { id: MODEL, maxTokens: 8000, input: 1.25 });
    await page.open(providerSettings);
    await openCatalog(browser, "Modelle", "Modell suchen…");
    await clickText(browser, customize, "Anpassen · geändert");
    assert.equal(await browser.evaluate(`${$(max)}.value`), "8000");
    assert.equal(await browser.evaluate(`${$(rate)}.value`), "1,25");

    await browser.leave();
    assert.deepEqual(browser.errors.filter((error) => !coreSwissFallback(error)), []);
    assert.deepEqual(page.server.errors, []);
  } finally {
    await page.close(c);
  }
});
