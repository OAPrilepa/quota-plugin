import { Command, ComposerPill, createKeyed, Plugin, Style, type ComposerPillTone, type IconName } from "@opencode/plugin/gui"
import { createSignal, Index, onCleanup, Show } from "solid-js"
import { barFill, compactSegments, providerForModel, reportGroups, type ReportAccount, type ReportWindow, type Tone } from "./format.ts"
import claude from "./gui/icons/claude.svg?raw"
import codex from "./gui/icons/codex.svg?raw"
import menuStyles from "./gui/menu.css?inline"
import { QuotaRpc } from "./rpc.ts"
import { fromWire, type Snapshot } from "./snapshot.ts"

const FALLBACK_INTERVAL_MS = 5 * 60 * 1000

// Provider marks from @lobehub/icons (MIT), adapted to currentColor.
const providerIcons = { claude, codex }

function pillTone(tone: Tone): ComposerPillTone | undefined {
  switch (tone) {
    case "ok": return "success"
    case "warn": return "warning"
    case "critical":
    case "empty": return "danger"
  }
}

export default Plugin.define({
  icons: providerIcons,
  i18n: {
    en: {
      title: "Subscription quotas",
      refresh: "Refresh",
      "refresh.command": "Refresh subscription quotas",
      "refresh.failed": "Failed to refresh subscription quotas",
      "status.unavailable": "Quotas unavailable",
      "status.unconfigured": "Set CPA_URL and CPA_QUOTA_KEY to see quotas.",
      "status.rejected": "Quota updates paused: {{reason}}. Refresh to retry.",
      "status.loading": "Loading quotas…",
      "status.empty": "No accounts found.",
      "row.plan": " · {{plan}}",
      "row.remaining": "{{window}} remaining quota",
      "row.reset": "resets in {{time}}",
      "row.error": "error: {{reason}}",
      "row.empty": "no quota data",
    },
  },
  setup(ctx) {
    ctx.add(Style, menuStyles)
    const [snapshot, setSnapshot] = createSignal<Snapshot>()
    const [unavailable, setUnavailable] = createSignal(false)
    const [refreshing, setRefreshing] = createSignal(false)

    async function refresh(force = false) {
      if (force && refreshing()) return
      const client = ctx.client
      const active = () => !ctx.signal.aborted && client === ctx.client
      if (force) setRefreshing(true)
      try {
        const wire = await client.rpc(QuotaRpc).get(force ? { force: true } : {}, { signal: ctx.signal })
        if (!active()) return
        const next = fromWire(wire)
        setSnapshot(next)
        setUnavailable(false)
        if (force && (next.failed || next.rejected)) {
          ctx.toast.show({ variant: "error", title: ctx.t("refresh.failed"), description: next.rejected })
        }
      } catch {
        if (!active()) return
        setUnavailable(true)
        if (force) ctx.toast.show({ variant: "error", title: ctx.t("refresh.failed") })
      } finally {
        if (force) setRefreshing(false)
      }
    }

    createKeyed(() => ctx.client, (client) => {
      const unsubscribe = client.rpc(QuotaRpc).events.on("changed", (event) => {
        if (ctx.signal.aborted || client !== ctx.client) return
        setSnapshot(fromWire(event.data))
        setUnavailable(false)
      })
      onCleanup(unsubscribe)
      void refresh()
    })
    const timer = setInterval(() => void refresh(), FALLBACK_INTERVAL_MS)

    const iconFor = (provider?: string): IconName => {
      if (provider === "claude" || provider === "codex") return ctx.icons[provider]
      return "status"
    }

    function status(): { label: string; tone?: ComposerPillTone; loading?: boolean } | undefined {
      const snap = snapshot()
      if (snap && !snap.configured) return { label: ctx.t("status.unconfigured"), tone: "warning" }
      if (snap?.rejected) return { label: ctx.t("status.rejected", { reason: snap.rejected }), tone: "danger" }
      if (!snap?.accounts?.length && (snap?.failed || unavailable())) return { label: ctx.t("status.unavailable") }
      if (!snap?.accounts) return { label: ctx.t("status.loading"), loading: true }
    }

    function WindowRow(props: { window: ReportWindow }) {
      const tone = () => pillTone(props.window.tone)
      return (
        <div class="cpa-quota-window">
          <span class="cpa-quota-muted">{props.window.label}</span>
          <span class="cpa-quota-track" aria-hidden="true">
            <span data-cpa-tone={tone()} style={{ width: `${barFill(props.window.remainingPct, 100)}%` }} />
          </span>
          <span
            class="cpa-quota-percent"
            data-cpa-tone={tone()}
            role="meter"
            aria-label={ctx.t("row.remaining", { window: props.window.label })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={props.window.remainingPct}
          >
            {props.window.pct}
          </span>
          <div class="cpa-quota-meta cpa-quota-muted">
            <Show when={props.window.detail}>{(detail) => <span>{detail()}</span>}</Show>
            <Show when={props.window.reset}>{(time) => <span>{ctx.t("row.reset", { time: time() })}</span>}</Show>
          </div>
        </div>
      )
    }

    function Account(props: { provider: string; account: ReportAccount }) {
      const name = () => snapshot()?.providers?.find((m) => m.id === props.provider)?.name ?? props.provider
      const plan = () => props.account.plan ? ctx.t("row.plan", { plan: props.account.plan }) : ""
      return (
        <section class="cpa-quota-account">
          <span class="cpa-quota-mark" role="img" aria-label={name()} title={name()}>
            <ctx.ui.Icon
              name={iconFor(props.provider)}
              size="large"
              class={props.provider === "claude" ? "cpa-quota-claude" : undefined}
            />
          </span>
          <div class="cpa-quota-data">
            <div class="cpa-quota-identity" title={props.account.account + plan()}>
              <strong>{props.account.account}</strong>
              <span class="cpa-quota-muted">{plan()}</span>
            </div>
            <Show when={props.account.error}>
              {(reason) => <span data-cpa-tone="danger">{ctx.t("row.error", { reason: reason() })}</span>}
            </Show>
            <Show when={!props.account.error && !props.account.windows.length}>
              <span class="cpa-quota-muted">{ctx.t("row.empty")}</span>
            </Show>
            <Index each={props.account.windows}>{(w) => <WindowRow window={w()} />}</Index>
            <Show when={props.account.stale}>{(stale) => <span class="cpa-quota-muted">{stale()}</span>}</Show>
          </div>
        </section>
      )
    }

    function Report() {
      const groups = () => reportGroups(snapshot()?.providers ?? [], snapshot()?.accounts ?? [])
      return (
        <Index each={groups()} fallback={<span class="cpa-quota-muted">{ctx.t("status.empty")}</span>}>
          {(group) => (
            <Index each={group().accounts}>
              {(account) => <Account provider={group().provider} account={account()} />}
            </Index>
          )}
        </Index>
      )
    }

    ctx.add(ComposerPill, {
      id: "quota",
      show(input) {
        const title = ctx.t("title")
        const state = status()
        if (state) return { title, label: state.label, icon: "status", tone: state.tone }

        const snap = snapshot()
        const metas = snap?.providers ?? []
        const accounts = snap?.accounts ?? []
        const model = input.screen.composer.model()
        const provider = providerForModel(metas, model?.modelID, model?.providerID)
        const now = Date.now()
        const segments = compactSegments(metas, accounts, provider, now)
        if (!segments.length) return undefined

        const tones = segments.map((segment) => pillTone(segment.tone))
        const tone = tones.includes("danger") ? "danger" : tones.includes("warning") ? "warning" : tones.includes("success") ? "success" : undefined
        const displayedProviders = segments.flatMap((segment) => segment.provider ? [segment.provider] : [])
        const icon = iconFor(displayedProviders.length === 1 ? displayedProviders[0] : undefined)
        return {
          title,
          label: segments.map((segment) => segment.provider && icon !== "status" ? "" : segment.text).join(""),
          icon,
          tone,
        }
      },
      menu() {
        return (
          <div class="cpa-quota" data-mode={ctx.appearance.mode()}>
            <div class="cpa-quota-heading">
              <h2>{ctx.t("title")}</h2>
              <ctx.ui.Button
                variant="ghost-muted"
                size="small"
                icon="outline-rotate-clockwise"
                busy={refreshing()}
                onClick={() => void refresh(true)}
              >
                <span class="cpa-quota-refresh">{ctx.t("refresh")}</span>
              </ctx.ui.Button>
            </div>
            <div class="cpa-quota-body">
              <Show when={status()} fallback={<Report />}>
                {(state) => (
                  <div class="cpa-quota-status cpa-quota-muted" role="status">
                    <Show when={state().loading}><ctx.ui.Loader size="small" /></Show>
                    {state().label}
                  </div>
                )}
              </Show>
            </div>
          </div>
        )
      },
    })

    ctx.add(Command, (): Command => ({
      id: "refresh",
      title: ctx.t("refresh.command"),
      slash: { name: "quota" },
      run: () => refresh(true),
    }))

    return () => clearInterval(timer)
  },
})
