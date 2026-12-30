import type { Catalog } from "./en.ts";

// The standard German wording is also idiomatic in Austria.
export const deAT = {} satisfies Partial<Catalog>;

// Swiss Standard German uses ss in place of ß.
export const deCH = {
  gatewayUrlRequired: "Für den LiteLLM-Proxy ist eine HTTPS-URL erforderlich (HTTP ist ausschliesslich über Loopback zulässig).",
  errorOutputContext: "Die maximale Ausgabe ist grösser als das Kontextfenster.",
} satisfies Partial<Catalog>;
