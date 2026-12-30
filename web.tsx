import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Interval } from "./src/schedule.ts";
import {
  defineFacet,
  Translations,
  type Context,
  type MessageData,
} from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  type MakeProps,
  messageOf,
  NeurologyIcon,
  type Owned,
  RowList,
  RowSheet,
  ValueRow,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useMakeState,
  useMessages,
  useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import {
  ModelsRefreshedRow,
  PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import { effective } from "./src/preferences.ts";
import { Gateway, type Preference } from "./contract.ts";
import type { Catalog } from "./src/i18n/en.ts";
import { messages, translations } from "./src/i18n/messages.ts";
import { normalizeBaseUrl } from "./src/discover.ts";
import { parseOverrideNumber, priceOverrideLimits, tokenOverrideLimits } from "./src/override-number.ts";

// SDK 1.12's useAction provides the native lifecycle and localizes a refusal
// at settlement. Also retain its message data so an already-shown refusal
// can be rendered again when the reader changes language.
function useProviderAction(of?: Owned) {
  const { run: nativeRun, pending, error } = useAction(of);
  const messageText = useMessageText();
  const [failure, setFailure] = useState<{
    owner: Owned | undefined;
    message?: MessageData;
  }>();
  const run = useCallback(
    <T,>(call: (context: Context) => T | Promise<T>) =>
      nativeRun(async (context) => {
        const attempt = { owner: of };
        setFailure(attempt);
        try {
          return await call(context);
        } catch (error) {
          const message = messageOf(error);
          if (message)
            setFailure((previous) =>
              previous === attempt ? { ...attempt, message } : previous,
            );
          throw error;
        }
      }),
    [nativeRun, of],
  );
  return {
    run,
    pending,
    error:
      error !== undefined && failure?.owner === of && failure?.message
        ? messageText(failure.message)
        : error,
  };
}

function Make({ onState, blocked }: MakeProps<{ url: string }>) {
  const { t } = useMessages(messages);
  const [url, set] = useState("");
  const helpId = useId();
  useMakeState(onState, () => {
    try {
      return {
        kind: "ready",
        name: t("title") + " · " + new URL(url).hostname,
        input: { url: normalizeBaseUrl(url) },
      };
    } catch {
      return {
        kind: "missing",
        line: t("gatewayUrlRequired"),
      };
    }
  }, [url, t]);
  return (
    <div>
      <label>
        {t("gatewayUrl")}
        <input
          aria-describedby={helpId}
          style={{ display: "block", width: "100%" }}
          type="url"
          disabled={blocked}
          placeholder="https://litellm.example.com"
          value={url}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <span id={helpId}>{t("gatewayKeyHelp")}</span>
    </div>
  );
}
const read = [
  "info",
  "modelsRefreshedAt",
  "promptCache",
  "endpoint",
  "modelDetails",
  "interval",
  "changes",
  "syncFailed",
] as const;
type Login = NonNullable<
  ThingSettingsProps<typeof Gateway, typeof read>["held"]["can"]["login"]
>;
function AccountBudget({ login }: { login: Login }) {
  const { t } = useMessages(messages);
  const { run, pending, error } = useProviderAction(login);
  const [revision, retry] = useState(0);
  const [data, setData] = useState<{
    spend: number;
    max: number | null;
    at: number;
    resetAt?: number;
  } | null>(null);
  const [status, setStatus] = useState<"denied" | "unavailable" | null>(null);
  // Changing the page language updates run without restarting the budget poll.
  const currentRun = useRef(run);
  useEffect(() => {
    currentRun.current = run;
  }, [run]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const reply = await currentRun.current((ctx) => login.budget({}, ctx));
      if (stopped) return;
      if (reply.kind === "busy") {
        timer = setTimeout(refresh, 1000);
        return;
      }
      if (reply.kind === "failed") return;
      const value = reply.value;
      if (value.kind === "denied") {
        setStatus("denied");
        setData(null);
        return;
      }
      if (value.kind === "ok") {
        setData({ ...value, at: Date.now() });
        setStatus(null);
      } else setStatus("unavailable");
      timer = setTimeout(refresh, 60000);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [login, revision]);
  const max = data?.max;
  const percent = data && max && max > 0 ? (100 * data.spend) / max : 0;
  const warning =
    percent >= 95 ? "budgetCritical" : percent >= 80 ? "budgetWarning" : null;
  return (
    <section style={{ display: "grid", gap: 6 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <strong>{t("budgetTitle")}</strong>
        <button
          type="button"
          disabled={pending}
          onClick={() => retry((x) => x + 1)}
        >
          {t(pending ? "loading" : "refresh")}
        </button>
      </div>
      {data && (
        <>
          <div>
            {max != null
              ? t("budgetTotals", t("usd", data.spend), t("usd", max))
              : t("budgetUncapped", t("usd", data.spend))}
          </div>
          {max != null && max > 0 && (
            <progress
              aria-label={t("budgetProgress")}
              style={{ width: "100%" }}
              value={Math.min(max, Math.max(0, data.spend))}
              max={max}
            />
          )}
          {warning && (
            <strong>
              {t(
                "budgetNotice",
                t(warning),
                t("percent", Math.floor(percent) / 100),
              )}
            </strong>
          )}
          {!!data.resetAt && (
            <small>{t("budgetResetAt", t("dateTime", data.resetAt))}</small>
          )}
          <small>
            {max != null
              ? t(
                  max >= data.spend ? "budgetRemaining" : "budgetOver",
                  t("usd", Math.abs(max - data.spend)),
                ) + " · "
              : ""}
            {t("budgetCheckedAt", t("time", data.at))}
          </small>
        </>
      )}
      {status && (
        <small>{t(status === "denied" ? "budgetDenied" : "budgetUnavailable")}</small>
      )}
      <ErrorLine text={error} />
    </section>
  );
}
type SettingsData = ThingSettingsProps<
  typeof Gateway,
  typeof read
>["held"]["data"];
type CatalogProps = {
  login?: Login;
  details: SettingsData["modelDetails"];
};
function CatalogRow(props: CatalogProps) {
  const { t } = useMessages(messages);
  const [open, setOpen] = useState(false);
  const total = props.details.length;
  const visible = props.details.filter((d) => !d.preference?.hidden).length;
  return (
    <>
      <ValueRow
        label={t("models")}
        value={
          visible === total
            ? t("number", total)
            : t("catalogCount", t("number", visible), t("number", total))
        }
        onChoose={() => setOpen(true)}
      />
      {open && (
        <RowSheet
          title={t("models")}
          line={t("title")}
          Icon={NeurologyIcon}
          onClose={() => setOpen(false)}
        >
          {() => <ModelList {...props} />}
        </RowSheet>
      )}
    </>
  );
}
type Detail = CatalogProps["details"][number];
function Customize({ item, login }: { item: Detail; login: Login }) {
  const { t } = useMessages(messages);
  const { raw, preference: p } = item;
  const { run, error, pending } = useProviderAction(login);
  const formatId = useId();
  const statusId = useId();
  const examplePrice = t("editNumber", 1.25);
  const decimal = examplePrice.replace(/[0-9]/g, "");
  const fields = [
    ["contextWindow", "context", raw.contextWindow, false],
    ["maxTokens", "maxOutput", raw.maxTokens, false],
    ["input", "inputPrice", raw.cost.input, true],
    ["output", "outputPrice", raw.cost.output, true],
  ] as const;
  type Field = typeof fields[number];
  const [status, setStatus] = useState<"saved" | "errorOutputContext" | Field | null>(null);
  const invalid = typeof status === "object" && status ? status : null;
  const limits = invalid?.[3] ? priceOverrideLimits : tokenOverrideLimits;
  async function save(next: Preference) {
    setStatus(null);
    const reply = await run((ctx) => login.customize(next, ctx));
    if (reply.kind === "done") setStatus("saved");
  }
  return (
    <div style={{ marginBottom: 14 }}>
      <label>
        <input
          type="checkbox"
          checked={!p?.hidden}
          disabled={pending}
          onChange={(event) => {
            const hidden = !event.currentTarget.checked;
            void run((ctx) => login.visibility({ ids: [raw.id], hidden }, ctx));
          }}
        />{" "}
        {t("pickerAvailable")}
      </label>
      <details>
        <summary style={{ cursor: "pointer", paddingBlock: 8 }}>
          {t(
            p && Object.keys(p).some((k) => k !== "id" && k !== "hidden")
              ? "customizeModified"
              : "customize",
          )}
        </summary>
        <form
          key={JSON.stringify(p)}
          style={{ display: "grid", gap: 8 }}
          onChange={() => setStatus(null)}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next: Preference = {
              id: raw.id,
              ...(p?.hidden ? { hidden: true } : {}),
            };
            const alias = String(form.get("alias") ?? "").trim();
            if (alias) next.alias = alias;
            for (const field of fields) {
              const [key, , , price] = field;
              const value = parseOverrideNumber(form.get(key), decimal, price);
              if (value === null) {
                setStatus(field);
                const input = event.currentTarget.elements.namedItem(key);
                if (input instanceof HTMLInputElement) input.focus();
                return;
              }
              if (value !== undefined) next[key] = value;
            }
            for (const key of ["vision", "reasoning"] as const) {
              const value = form.get(key);
              if (value) next[key] = value === "yes";
            }
            if (
              next.maxTokens !== undefined &&
              next.maxTokens > (next.contextWindow ?? raw.contextWindow)
            ) {
              setStatus("errorOutputContext");
              return;
            }
            void save(next);
          }}
        >
          <small>{t("proxyDefaultsHelp")}</small>
          <small id={formatId}>{t("numericInputHelp", t("editNumber", 8000), examplePrice)}</small>
          <label>
            {t("displayName")}
            <input
              style={{ width: "100%", boxSizing: "border-box" }}
              name="alias"
              maxLength={120}
              defaultValue={p?.alias}
              placeholder={raw.id}
            />
          </label>
          {fields.map(([key, label, original, price]) => {
            const formatted = t(price ? "rate" : "number", original);
            const saved = p?.[key];
            const bad = invalid?.[0] === key;
            return (
              <label
                key={key}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1.5fr 1fr",
                  gap: 8,
                }}
              >
                <span>
                  {t(label)} <small>({formatted})</small>
                </span>
                <input
                  style={{ minWidth: 0 }}
                  name={key}
                  type="text"
                  inputMode={price ? undefined : "numeric"}
                  aria-describedby={bad ? `${formatId} ${statusId}` : formatId}
                  aria-invalid={bad || undefined}
                  defaultValue={saved === undefined ? "" : t("editNumber", saved)}
                  placeholder={t("editNumber", original)}
                />
              </label>
            );
          })}
          {(["vision", "reasoning"] as const).map((key) => (
            <label key={key}>
              {t(key)}{" "}
              <select
                name={key}
                defaultValue={
                  p?.[key] === undefined ? "" : p[key] ? "yes" : "no"
                }
              >
                <option value="">{t(raw[key] ? "proxyYes" : "proxyNo")}</option>
                <option value="yes">{t("yes")}</option>
                <option value="no">{t("no")}</option>
              </select>
            </label>
          ))}
          <div>
            <button disabled={pending}>{t("save")}</button>{" "}
            <button
              type="button"
              disabled={pending}
              onClick={(e) => {
                e.currentTarget.form?.reset();
                void save({
                  id: raw.id,
                  ...(p?.hidden ? { hidden: true } : {}),
                });
              }}
            >
              {t("proxyDefaults")}
            </button>
          </div>
          <small id={statusId} role="status">
            {invalid
              ? t("numericInputInvalid", t(invalid[1]), t("editNumber", limits.min), t("editNumber", limits.max))
              : typeof status === "string" && t(status)}
          </small>
        </form>
      </details>
      <ErrorLine text={error} />
    </div>
  );
}
// Prefix real values so no reported provider is mistaken for the unknown or all filters.
const providerValue = (vendor: string | undefined) =>
  vendor === undefined ? "unknown" : `provider:${vendor}`;
type ThinkingLabel = Extract<keyof Catalog, `thinking${string}`>;
const thinkingLabels = new Map<string, ThinkingLabel>([
  ["off", "thinkingOff"],
  ["none", "thinkingOff"],
  ["minimal", "thinkingMinimal"],
  ["low", "thinkingLow"],
  ["medium", "thinkingMedium"],
  ["high", "thinkingHigh"],
  ["xhigh", "thinkingXHigh"],
  ["max", "thinkingMax"],
] as const);

function ModelList({ details, login }: CatalogProps) {
  const { t } = useMessages(messages);
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("");
  const [scope, setScope] = useState("all");
  const [regex, setRegex] = useState(false);
  const action = useProviderAction(login);
  const vendors = [...new Set(details.map((d) => d.raw.vendor))].sort();
  const words = query.toLowerCase().trim().split(/\s+/);
  let pattern: RegExp | undefined,
    invalid = false;
  if (regex) {
    try {
      if (/[(){}]/.test(query) || query.split(/[+*?]/).length > 3)
        invalid = true;
      else pattern = new RegExp(query, "i");
    } catch {
      invalid = true;
    }
  }
  const visible = details.filter(({ raw, preference: p }) => {
    if (invalid || (vendor && providerValue(raw.vendor) !== vendor))
      return false;
    if (scope !== "all" && Boolean(p?.hidden) !== (scope === "hidden"))
      return false;
    const labels = [raw.id, p?.alias ?? ""];
    return pattern
      ? labels.some((x) => pattern!.test(x))
      : words.every((w) => labels.join(" ").toLowerCase().includes(w));
  });
  return (
    <div style={{ minWidth: 0 }}>
      {details.length > 0 && (
        <input
          type="search"
          maxLength={100}
          aria-label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          style={{
            boxSizing: "border-box",
            width: "100%",
            padding: "8px 10px",
            color: "inherit",
            background: "transparent",
            border:
              "1px solid color-mix(in srgb, currentColor 20%, transparent)",
            borderRadius: 8,
            marginBottom: 8,
          }}
        />
      )}
      <div
        style={{
          display: "flex",
          gap: 6,
          flexWrap: "wrap",
          alignItems: "center",
          marginBottom: 8,
        }}
      >
        <select
          aria-label={t("provider")}
          value={vendor}
          onChange={(e) => setVendor(e.target.value)}
        >
          <option value="">{t("allProviders")}</option>
          {vendors.map((v) => (
            <option key={providerValue(v)} value={providerValue(v)}>
              {v ?? t("providerUnknown")}
            </option>
          ))}
        </select>
        <select
          aria-label={t("visibility")}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="all">{t("allModels")}</option>
          <option value="visible">{t("visibleModels")}</option>
          <option value="hidden">{t("hiddenModels")}</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={regex}
            onChange={(e) => setRegex(e.target.checked)}
          />{" "}
          {t("regex")}
        </label>
      </div>
      {invalid && <small>{t("invalidPattern")}</small>}
      {login && visible.length > 0 && (
        <>
          <small>{t("visibilityWarning")}</small>
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              marginBlock: 8,
            }}
          >
            {[false, true].map((hidden) => {
              const ids = visible
                .filter((d) => Boolean(d.preference?.hidden) !== hidden)
                .map((d) => d.raw.id);
              const count = t("number", ids.length);
              return (
                <button
                  key={String(hidden)}
                  disabled={action.pending || !ids.length}
                  onClick={() => {
                    if (
                      ids.length > 1 &&
                      !window.confirm(
                        t(hidden ? "confirmHide" : "confirmShow", count),
                      )
                    )
                      return;
                    void action.run((ctx) =>
                      login.visibility({ ids, hidden }, ctx),
                    );
                  }}
                >
                  {t(hidden ? "hideModels" : "showModels", count)}
                </button>
              );
            })}
          </div>
          <ErrorLine text={action.error} />
        </>
      )}
      {visible.length === 0 && !invalid && (
        <p role="status">
          {t(details.length ? "noMatchingModels" : "noAvailableModels")}
        </p>
      )}
      {visible.map((item) => {
        const { raw, preference } = item;
        const d = effective(raw, preference);
        const { id: model, name, contextWindow, reasoning, cost } = d;
        const levels = reasoning ? d.efforts : undefined;
        return (
          <details
            key={model}
            style={{
              borderBottom:
                "1px solid color-mix(in srgb, currentColor 12%, transparent)",
              overflowWrap: "anywhere",
            }}
          >
            <summary
              style={{
                cursor: "pointer",
                paddingBlock: 12,
                fontWeight: 500,
                display: "list-item",
              }}
            >
              {preference?.hidden ? t("hiddenModelTitle", name) : name}
            </summary>
            {name !== model && <small>{t("modelId", model)}</small>}
            {login && <Customize item={item} login={login} />}
            <dl
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.25fr)",
                gap: "8px 12px",
                margin: "0 0 16px",
                fontSize: "0.92em",
              }}
            >
              {d.vendor && (
                <>
                  <dt>{t("provider")}</dt>
                  <dd style={{ margin: 0 }}>{d.vendor}</dd>
                </>
              )}
              <dt>{t("reasoning")}</dt>
              <dd style={{ margin: 0 }}>
                {levels?.length
                  ? levels
                      .map((level) => {
                        const label = thinkingLabels.get(level);
                        return label ? t(label) : level;
                      })
                      .join(" · ")
                  : t(reasoning ? "reasoningUnspecified" : "no")}
              </dd>
              <dt>{t("context")}</dt>
              <dd style={{ margin: 0 }}>
                {t("tokenCount", t("number", contextWindow), contextWindow === 1)}
              </dd>
              <dt>{t("maxOutput")}</dt>
              <dd style={{ margin: 0 }}>
                {t("tokenCount", t("number", d.maxTokens), d.maxTokens === 1)}
              </dd>
              <dt>{t("inputs")}</dt>
              <dd style={{ margin: 0 }}>
                {t(d.vision ? "textAndImages" : "textOnly")}
              </dd>
              <dt>{t("api")}</dt>
              <dd style={{ margin: 0 }}>{d.api}</dd>
              <dt>{t("prices")}</dt>
              <dd style={{ margin: 0 }}>
                {!cost.input && !cost.output ? (
                  t("pricesUnavailable")
                ) : (
                  <>
                    {t("inputRate", t("rate", cost.input))}
                    <br />
                    {t("outputRate", t("rate", cost.output))}
                  </>
                )}
              </dd>
              {(cost.cacheRead > 0 || cost.cacheWrite > 0) && (
                <>
                  <dt>{t("cachePrices")}</dt>
                  <dd style={{ margin: 0 }}>
                    {t("cacheReadRate", t("rate", cost.cacheRead))}
                    <br />
                    {t("cacheWriteRate", t("rate", cost.cacheWrite))}
                  </dd>
                </>
              )}
            </dl>
          </details>
        );
      })}
    </div>
  );
}
function Settings({
  thing,
  held,
  readOnly,
}: ThingSettingsProps<typeof Gateway, typeof read>) {
  const { t } = useMessages(messages);
  const [key, set] = useState("");
  const login = held.can.login;
  const action = useProviderAction(login);
  const manage = readOnly ? undefined : held.can.manage;
  const refresh = useProviderAction(manage);
  const { endpoint, modelsRefreshedAt, promptCache, info } = held.data;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <strong style={{ overflowWrap: "anywhere" }}>{endpoint}</strong>
      {!readOnly && login && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const value = key;
            set("");
            void action.run((ctx) => login.connect({ key: value }, ctx));
          }}
        >
          <label>
            {t("apiKey")}
            <input
              style={{ display: "block", width: "100%", marginBlock: 8 }}
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <button disabled={!key.trim() || action.pending || refresh.pending}>
            {t(
              action.pending
                ? "connecting"
                : info.status === "signedIn"
                  ? "replaceKey"
                  : "connectAndLoad",
            )}
          </button>
        </form>
      )}
      <ErrorLine text={action.error} />
      {!readOnly && login && info.status === "signedIn" && (
        <AccountBudget
          key={
            thing +
            ":" +
            (modelsRefreshedAt.kind === "refreshed" ? modelsRefreshedAt.at : 0)
          }
          login={login}
        />
      )}
      <RowList>
        <CatalogRow
          login={readOnly ? undefined : login}
          details={held.data.modelDetails}
        />
        <ModelsRefreshedRow
          refreshedAt={modelsRefreshedAt}
          refresh={
            manage
              ? {
                  run: () =>
                    void refresh.run((ctx) => manage.refreshModels({}, ctx)),
                  pending: refresh.pending,
                }
              : undefined
          }
        />
      </RowList>
      <label>
        {t("catalogSync")}{" "}
        <select
          value={held.data.interval}
          disabled={!login || readOnly || action.pending}
          onChange={(event) => {
            const interval = event.currentTarget.value as Interval;
            if (login)
              void action.run((ctx) => login.setInterval({ interval }, ctx));
          }}
        >
          <option value="manual">{t("intervalManual")}</option>
          <option value="15m">{t("interval15m")}</option>
          <option value="1h">{t("interval1h")}</option>
          <option value="6h">{t("interval6h")}</option>
          <option value="24h">{t("interval24h")}</option>
        </select>
      </label>
      {held.data.syncFailed && <small>{t("syncFailed")}</small>}
      {(held.data.changes.added.length > 0 ||
        held.data.changes.removed.length > 0) && (
        <details>
          <summary>
            {t(
              "catalogChanges",
              t("number", held.data.changes.added.length),
              t("number", held.data.changes.removed.length),
            )}
          </summary>
          {held.data.changes.added.map((id) => (
            <div key={id}>+ {id}</div>
          ))}
          {held.data.changes.removed.map((id) => (
            <div key={id}>− {id}</div>
          ))}
        </details>
      )}
      <ErrorLine text={refresh.error} />
      <PromptCacheSettings
        provider={thing}
        promptCache={promptCache}
        set={manage?.setPromptCache}
      />
    </div>
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, translations);
  thingPage(self, Gateway, {
    title: messages.message("title"),
    icon: NeurologyIcon,
    views: [],
    configuration: true,
    make: { component: Make },
    settings: { component: Settings, read },
  });
});
