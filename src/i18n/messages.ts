import { litellm } from "../../plugin.ts";
import { bg } from "./bg.ts";
import { de } from "./de.ts";
import { deAT, deCH } from "./de-regions.ts";
import { en, type Catalog } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { it } from "./it.ts";
import { nl } from "./nl.ts";
import { pl } from "./pl.ts";
import { pt } from "./pt.ts";

// English declares the keys and is Chord's final fallback. Register the regional tags
// for Pi's Language picker, inheriting German in one place. Chord also follows the
// locale's base chain for tags a device or another catalog supplies.
export const catalogs = {
  en,
  fr,
  de,
  it,
  pl,
  es,
  pt,
  nl,
  bg,
  "de-AT": { ...de, ...deAT },
  "de-CH": { ...de, ...deCH },
};

export function isHttpStatus(value: unknown): value is string {
  return typeof value === "string" && value.length === 3 && /^[1-5][0-9]{2}$/.test(value);
}

// Refusals cross a link as message data. Do not interpolate a missing or
// untrusted parameter, even though the producer normally sends a status code.
function withSafeRefusals(catalog: Catalog): Catalog {
  return {
    ...catalog,
    errorDiscoveryHttp: (status, ...extra: unknown[]) =>
      extra.length === 0 && isHttpStatus(status)
        ? catalog.errorDiscoveryHttp(status)
        : catalog.errorDiscovery,
  };
}

export const messages = litellm.messages(Object.fromEntries(
  Object.entries(catalogs).map(([locale, catalog]) => [locale, withSafeRefusals(catalog)]),
));
export const translations = messages.translations;
