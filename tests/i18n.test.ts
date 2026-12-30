import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BACKGROUND_CONTEXT as c,
  createHost,
  createLanguage,
  defineFacet,
  renderMessage,
  Translations,
  translationsFacet,
  type HostError,
  type MessageParam,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { common, en } from "../src/i18n/en.ts";
import { catalogs, messages, translations } from "../src/i18n/messages.ts";

const locales = ["en", "fr", "de", "it", "pl", "es", "pt", "nl", "bg", "de-AT", "de-CH"];

test("all LiteLLM locales offer complete catalogs and keep every interpolation", () => {
  assert.deepEqual(Object.keys(catalogs), locales);
  assert.deepEqual(translations.map(({ locale }) => locale), locales);
  for (const [locale, catalog] of Object.entries(catalogs)) {
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), locale);
    for (const [key, source] of Object.entries(en)) {
      const target = catalog[key as keyof typeof en];
      assert.equal(typeof target, typeof source, `${locale}:${key}`);
      if (typeof target === "string") {
        assert(target.trim(), `${locale}:${key} is empty`);
      } else if (typeof source === "function" && !Object.hasOwn(common, key)) {
        assert.equal(target.length, source.length, `${locale}:${key} argument count`);
        const args = Array.from({ length: source.length }, (_, i) => `〖fixture-${i}〗`);
        // Every non-formatting interpolation accepts display text, including opaque IDs and aliases.
        const text = (target as (...args: string[]) => string)(...args);
        for (const arg of args) {
          assert.equal(text.split(arg).length - 1, 1, `${locale}:${key} interpolation ${arg}`);
        }
      }
    }
  }
});

test("Pi translation resolution uses the chosen locale, its base, and English", async (t) => {
  const errors: HostError[] = [];
  const host = createHost<PiRoamPrincipal>({ onError: (error) => errors.push(error) });
  t.after(() => host.close(c));
  const otherLocale = {
    namespace: messages.namespace,
    locale: "fr-CA",
    messages: { searchLabel: "Rechercher un modèle (Canada)" },
  };
  const loaded = await host.load([
    { name: "chord.translations", facet: translationsFacet() },
    { name: "local.litellm", facet: defineFacet((_host, self) => self.contribute(Translations, translations)) },
    { name: "test.locale", facet: defineFacet((_host, self) => self.contribute(Translations, [otherLocale])) },
  ], c);
  assert.deepEqual(loaded.failed, []);
  const registry = (await host.registry(Translations, c)).value;
  const reports: unknown[] = [];
  const language = (locale: string) => createLanguage(locale, registry, (report) => reports.push(report));
  assert.deepEqual(registry.locales, [...locales, "fr-CA"].sort());
  assert.equal(messages.in(undefined)("models"), "Models");
  const canadian = messages.in(language("fr-CA"));
  assert.equal(canadian("searchLabel"), otherLocale.messages.searchLabel);
  assert.equal(canadian("models"), "Modèles");
  assert.equal(messages.in(language("is-IS"))("models"), "Models");
  assert.equal(messages.in(language("de-AT"))("models"), catalogs.de.models);
  assert.equal(messages.in(language("de-CH"))("models"), catalogs.de.models);
  assert.notEqual(catalogs["de-CH"].errorOutputContext, catalogs.de.errorOutputContext);
  assert.equal(messages.in(language("de-CH-1996"))("errorOutputContext"), catalogs["de-CH"].errorOutputContext);
  const failure = messages.message("errorDiscoveryHttp", "503");
  assert.deepEqual(failure, { namespace: "local.litellm", key: "errorDiscoveryHttp", params: ["503"] });
  assert.equal(renderMessage(failure, language("fr")), "Récupération des modèles LiteLLM : HTTP 503");
  assert.equal(renderMessage(failure, language("is-IS")), "LiteLLM discovery: HTTP 503");
  const malformed: MessageParam[][] = [[], [null], [503], [false], ["503\n"], ["503 secret"], ["999"], ["503", "extra"]];
  for (const locale of locales) {
    const active = language(locale);
    for (const params of malformed) {
      assert.equal(renderMessage({ ...failure, params }, active), catalogs[locale as keyof typeof catalogs].errorDiscovery);
    }
  }
  assert.equal(messages.in(language("en"))("tokenCount", "1"), "1 token");
  assert.equal(messages.in(language("en"))("tokenCount", "2"), "2 tokens");
  assert.equal(messages.in(language("fr"))("tokenCount", "1"), "1 jeton");
  assert.equal(messages.in(language("fr"))("tokenCount", "2"), "2 jetons");
  assert.equal(messages.in(language("fr"))("tokenCount", "١", true), "١ jeton");
  assert.match(catalogs.fr.inputPrice, /par million de jetons/);
  assert.match(catalogs.fr.outputPrice, /par million de jetons/);
  assert(reports.some((report) => typeof report === "object" && report !== null && "kind" in report && report.kind === "fallback"));
  assert.deepEqual(errors, []);
});

test("native formatter context handles local numbers, prices, budgets and dates", () => {
  const emptyIndex = { catalogs: new Map(), own: new Map(), locales: [] };
  const amount = 12345.67;
  const at = Date.UTC(2026, 9, 21, 21, 6, 5);
  const unexpected = (report: unknown) => assert.fail(JSON.stringify(report));
  for (const locale of locales) {
    const t = messages.in(createLanguage(locale, emptyIndex, unexpected));
    assert.equal(t("number", amount), new Intl.NumberFormat(locale).format(amount), locale);
    assert.equal(t("rate", amount), new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }).format(amount), locale);
    assert.equal(t("editNumber", amount), new Intl.NumberFormat(locale, { useGrouping: false, numberingSystem: "latn", maximumSignificantDigits: 21 }).format(amount), locale);
    assert.equal(t("editNumber", 8000), "8000", locale);
    assert.equal(t("usd", amount), new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(amount), locale);
    assert.equal(t("percent", 0.79), new Intl.NumberFormat(locale, { style: "percent" }).format(0.79), locale);
    assert.equal(t("dateTime", at), new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(at), locale);
    assert.equal(t("time", at), new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(at), locale);
  }
  const german = messages.in(createLanguage("de", emptyIndex, unexpected));
  assert.equal(german("number", 8000), "8.000");
  assert.equal(german("editNumber", 8000), "8000");
  assert.equal(german("editNumber", 1.25), "1,25");
  assert.equal(german("editNumber", 0.0000001), "0,0000001");
  const t = messages.in(createLanguage("fr", emptyIndex, unexpected, "fr-CA"));
  assert.equal(t("usd", amount), Intl.NumberFormat("fr-CA", { style: "currency", currency: "USD" }).format(amount));
});
