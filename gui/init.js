// Desktop GUI half (Psychoscript). Displays the snapshots published by the server plugin's RPC.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const fmt = require("./format.js");

const FALLBACK_INTERVAL_MS = 5 * 60 * 1000;
const BAR_WIDTH = 80;

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Server = ctx.GetService("Server");
    const Composer = ctx.GetService("Composer");
    const Toast = ctx.GetService("Toast");
    const Dialog = ctx.GetService("Dialog");

    const changed = ctx.CreateSignal();
    let pillReg;
    let snapshot;
    let unavailable = false;
    let refreshing = false;

    const t = (key, vars) => I18n.T(key, vars);
    const notify = () => {
        changed.Fire();
        if (pillReg) pillReg.Refresh();
    };
    const pillTone = (tone) => {
        switch (tone) {
            case "ok":
                return "success";
            case "warn":
            case "warning":
                return "warning";
            case "critical":
            case "empty":
            case "danger":
                return "danger";
            default:
                return undefined;
        }
    };
    const toneColor = (tone) => {
        switch (tone) {
            case "ok":
                return "status-success";
            case "warn":
                return "status-warning";
            case "critical":
            case "empty":
            case "danger":
                return "status-danger";
            case "provider":
                return "text-base";
            case "label":
            case "stale":
                return "text-weak";
            default:
                return "text-base";
        }
    };

    function unwrapResponse(res) {
        if (!res || !res.ok) {
            const detail = res && (res.error || res.text || (res.status ? `HTTP ${res.status}` : ""));
            throw new Error(detail || "RPC failed");
        }
        const body = res.json;
        if (body && typeof body === "object" && body.output !== undefined) return body.output;
        return body;
    }

    async function refresh(force = false) {
        if (force && refreshing) return;
        if (force) {
            refreshing = true;
            notify();
        }
        try {
            const res = await Server.RpcAsync("cpa-quota", "get", force ? { force: true } : {});
            const wire = unwrapResponse(res);
            if (!wire || typeof wire !== "object") throw new Error("Invalid quota snapshot");
            snapshot = wire;
            unavailable = false;
            if (force && (wire.failed || wire.rejected)) {
                Toast.Error(t("refresh.failed"), wire.rejected || undefined);
            }
        } catch (_) {
            unavailable = true;
            if (force) Toast.Error(t("refresh.failed"));
        } finally {
            if (force) refreshing = false;
            notify();
        }
    }

    function status() {
        const snap = snapshot;
        if (snap && !snap.configured) return { label: t("status.unconfigured"), tone: "warn" };
        if (snap && snap.rejected) return { label: t("status.rejected", { reason: snap.rejected }), tone: "critical" };
        if (!(snap && snap.accounts && snap.accounts.length) && ((snap && snap.failed) || unavailable)) {
            return { label: t("status.unavailable") };
        }
        if (!snap || !snap.accounts) return { label: t("status.loading"), loading: true };
        return undefined;
    }

    function activeProvider(snap) {
        try {
            const model = Composer.Model();
            if (!model) return undefined;
            if (model.providerId === "codex_proxy") return "codex";
            return fmt.providerForModel(snap.providers || [], model.modelId, model.providerId);
        } catch (_) {
            return undefined;
        }
    }

    function statusNode(state) {
        return ui.row({ role: "status", gap: 8, align: "center", h: 20 }, [
            ui.text(state.loading ? "…" : "!", {
                size: 12,
                weight: "semibold",
                color: toneColor(state.tone || "stale"),
            }),
            ui.text(state.label, {
                size: 12,
                color: state.tone === "critical" ? "status-danger" : state.tone === "warn" ? "status-warning" : "text-weak",
                noWrap: true,
            }),
        ]);
    }

    function providerIcon(provider, size, label) {
        if (provider !== "claude" && provider !== "codex") return null;
        return ui.icon(provider, {
            size,
            label,
            color: provider === "claude" ? ui.hex("#d97757") : "text-base",
        });
    }

    function windowRow(w) {
        const fill = Math.max(0, Math.min(BAR_WIDTH, Math.round((Math.max(0, Math.min(100, w.remainingPct)) / 100) * BAR_WIDTH)));
        const meta = [];
        if (w.detail) meta.push(ui.text(w.detail, { size: 12, color: "text-base", wrap: true }));
        if (w.reset) meta.push(ui.text(t("row.reset", { time: w.reset }), { size: 12, color: "text-weak", wrap: true }));
        const line = ui.row({ w: "full", gap: 10, align: "center" }, [
            ui.text(w.label, { w: 48, size: 12, color: "text-weak", noWrap: true, truncate: true }),
            ui.box({ w: BAR_WIDTH, h: 4, radius: 2, fill: "surface-3" }, [ui.box({ w: fill, h: 4, radius: 2, fill: toneColor(w.tone) })]),
            ui.text(w.pct, {
                w: 42,
                size: 14,
                weight: "semibold",
                color: toneColor(w.tone),
                textAlign: "end",
                tabular: true,
                noWrap: true,
            }),
        ]);
        const children = [line];
        if (meta.length) children.push(ui.row({ w: "full", gap: 10, wrap: true, pl: 58 }, meta));
        return ui.col({ w: "full", gap: 3 }, children);
    }

    function reportNode() {
        const snap = snapshot;
        const groups = fmt.reportGroups((snap && snap.providers) || [], (snap && snap.accounts) || []);
        if (!groups.length) {
            return ui.text(t("status.empty"), { size: 13, color: "text-weak" });
        }
        const children = [];
        let accountCount = 0;
        for (const group of groups) {
            const meta = ((snap && snap.providers) || []).find((p) => p.id === group.provider);
            const providerName = (meta && meta.name) || group.provider;
            for (const account of group.accounts) {
                if (accountCount > 0) children.push(ui.divider({ w: "full", color: "border-weak" }));
                const fields = [];
                const header = [
                    ui.text(account.account, { size: 14, weight: "semibold", color: "text-strong", truncate: true }),
                ];
                if (account.plan) header.push(ui.text(` · ${account.plan}`, { size: 13, color: "text-weak", noWrap: true }));
                fields.push(ui.row({ gap: 4, align: "center", wrap: true }, header));
                if (account.error) {
                    fields.push(ui.text(t("row.error", { reason: account.error }), { size: 13, color: "status-danger" }));
                } else if (!account.windows.length) {
                    fields.push(ui.text(t("row.empty"), { size: 13, color: "text-weak" }));
                } else {
                    for (const w of account.windows) fields.push(windowRow(w));
                }
                if (account.stale) fields.push(ui.text(account.stale, { size: 12, color: "text-weak" }));
                const icon = providerIcon(group.provider, 20, providerName);
                children.push(
                    ui.row({ key: `${group.provider}-${accountCount}`, w: "full", gap: 10, align: "start" }, [
                        icon || ui.box({ w: 20, h: 20 }),
                        ui.col({ grow: 1, minW: 0, gap: 6 }, fields),
                    ])
                );
                accountCount++;
            }
        }
        return ui.col({ w: "full", gap: 12 }, children);
    }

    function openReport() {
        Dialog.Open("report");
        if (!snapshot) void refresh(false);
    }

    ctx.AddDialog({
        id: "report",
        title: t("title"),
        size: "normal",
        radius: 12,
        hideScrollbar: true,
        render: (view) => {
            const version = `${changed.Version()}:${I18n.Locale().id}`;
            return view.Memo("report", version, () => {
                const state = status();
                const body = state ? statusNode(state) : reportNode();
                return ui.col({ w: "full", gap: 12 }, [
                    body,
                    ui.row({ w: "full", justify: "end" }, [
                        ui.button({
                            text: t("refresh"),
                            variant: "ghost-muted",
                            icon: "outline-rotate-clockwise",
                            loading: refreshing,
                            onPress: () => void refresh(true),
                        }),
                    ]),
                ]);
            });
        },
    });

    pillReg = ctx.AddComposerPill({
        id: "quota",
        order: 10,
        show: () => {
            const snap = snapshot;
            const active = activeProvider(snap);
            if (!active) return null;
            const title = t("title");
            const state = status();
            if (state) {
                return {
                    title,
                    label: state.label,
                    icon: "status",
                    tone: pillTone(state.tone),
                };
            }
            if (!snap || !snap.accounts || !snap.accounts.length) return null;
            const accounts = snap.accounts.filter((a) => a.provider === active);
            const segments = fmt.compactSegments(snap.providers || [], accounts, active);
            if (!segments.length) return null;
            const tones = segments.map((s) => pillTone(s.tone));
            const tone = tones.includes("danger")
                ? "danger"
                : tones.includes("warning")
                  ? "warning"
                  : tones.includes("success")
                    ? "success"
                    : undefined;
            const providers = segments.flatMap((s) => (s.provider ? [s.provider] : []));
            const icon = providers.length === 1 && (providers[0] === "claude" || providers[0] === "codex") ? providers[0] : "status";
            const label = segments.map((s) => (s.provider && icon !== "status" ? "" : s.text)).join("");
            return { title, label, icon, tone };
        },
        renderMenu: (view) => {
            const version = `${changed.Version()}:${I18n.Locale().id}:${refreshing ? 1 : 0}`;
            return view.Memo("pill-menu", version, () => {
                const state = status();
                const body = state ? statusNode(state) : reportNode();
                return ui.col({ w: "full", gap: 12 }, [
                    ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
                        ui.text(t("title"), { size: 14, weight: "semibold", color: "text-strong", truncate: true }),
                        ui.button({
                            text: t("refresh"),
                            size: "small",
                            variant: "ghost-muted",
                            icon: "outline-rotate-clockwise",
                            loading: refreshing,
                            onPress: () => void refresh(true),
                        }),
                    ]),
                    ui.box({ w: "full", scrollY: true }, [body]),
                ]);
            });
        },
    });

    ctx.AddCommand({
        id: "refresh",
        title: t("refresh.command"),
        slash: { name: "quota" },
        run: () => {
            openReport();
            return refresh(true);
        },
    });

    Server.OnEvent("rpc.cpa-quota.changed").Connect((event) => {
        let wire = event && event.data;
        if (wire && typeof wire === "object" && wire.output !== undefined) wire = wire.output;
        if (!wire || typeof wire !== "object") return;
        snapshot = wire;
        unavailable = false;
        notify();
    });

    const timer = setInterval(() => void refresh(false), FALLBACK_INTERVAL_MS);
    ctx.Disposing.Connect(() => clearInterval(timer));

    void refresh(false);
});
