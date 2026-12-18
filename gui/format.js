// Display formatting for the Psychoscript Desktop GUI. Mirrors src/format.ts for wire snapshots.

const WARN_BELOW = 20;
const CRITICAL_BELOW = 5;

function providerForModel(providers, modelID, providerID) {
    if (providerID) {
        const p = providers.find((p) => p.id === providerID || (p.providerIDs && p.providerIDs.includes(providerID)));
        if (p) return p.id;
    }
    const m = String(modelID || "").toLowerCase().split("/").pop() || "";
    if (!m) return undefined;
    for (const p of providers) {
        if (p.modelPrefixes && p.modelPrefixes.some((x) => m.startsWith(String(x).toLowerCase()))) return p.id;
    }
    for (const p of providers) {
        if (!p.modelPattern) continue;
        try {
            if (new RegExp(p.modelPattern, "i").test(m)) return p.id;
        } catch (_) {}
    }
    return undefined;
}

function displayName(providers, id) {
    const meta = providers.find((p) => p.id === id);
    return (meta && meta.name) || id;
}

function formatReset(resetsAt, now) {
    const ms = resetsAt instanceof Date ? resetsAt.getTime() : Number(resetsAt);
    const mins = Math.max(0, Math.round((ms - now) / 60000));
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
}

function ago(since, now) {
    const ms = since instanceof Date ? since.getTime() : Number(since);
    return now - ms < 60000 ? "just now" : `${formatReset(now, ms)} ago`;
}

const pct = (n) => `${Math.round(n)}%`;

function mainWindows(ws) {
    const main = ws.filter((w) => w.label === "5h" || w.label === "7d");
    return main.length ? main : ws.slice(0, 2);
}

function toneFor(remainingPct) {
    if (remainingPct <= 0) return "empty";
    if (remainingPct < CRITICAL_BELOW) return "critical";
    if (remainingPct < WARN_BELOW) return "warn";
    return "ok";
}

const seg = (text, tone) => ({ text, tone });

function providerOrder(metas, accounts) {
    return [...new Set([...metas.map((p) => p.id), ...accounts.map((a) => a.provider)])];
}

function windowSegments(ws, now) {
    const out = [];
    mainWindows(ws).forEach((w, i) => {
        if (i > 0) out.push(seg(" · ", "label"));
        out.push(seg(`${w.label} `, "label"), seg(pct(w.remainingPct), toneFor(w.remainingPct)));
        if (w.label === "5h" && w.resetsAt && w.remainingPct < 99.5) out.push(seg(` (${formatReset(w.resetsAt, now)})`, "label"));
    });
    return out;
}

function minRemaining(a) {
    return a.windows.length ? Math.min(...mainWindows(a.windows).map((w) => w.remainingPct)) : Infinity;
}

function accountSegments(a, now) {
    if (!a || a.error || !a.windows.length) return [seg("n/a", "stale")];
    return windowSegments(a.windows, now);
}

function codexPreview(accounts, now) {
    let earliest = Infinity;
    let next;
    let fallback;
    for (const account of accounts) {
        if (account.error) continue;
        const windows = account.windows.filter((w) => w.label === "5h" || w.label === "7d");
        if (!windows.length) continue;
        fallback = fallback || account;
        const blocked = windows.filter((w) => w.remainingPct <= 0);
        if (!blocked.length) {
            const plan = account.plan ? [seg(`${account.plan} · `, "label")] : [];
            return [...plan, ...windowSegments(windows, now)];
        }
        const ready = Math.max(...blocked.map((w) => (w.resetsAt ? new Date(w.resetsAt).getTime() : Infinity)));
        if (ready < earliest) {
            earliest = ready;
            next = account;
        }
    }
    const plan = (next || fallback) && (next || fallback).plan;
    const reset = next ? ` (${formatReset(earliest, now)})` : "";
    return fallback ? [seg(`${plan ? `${plan} · ` : ""}0%${reset}`, "empty")] : [seg("n/a", "stale")];
}

function compactSegments(metas, accounts, activeProvider, now = Date.now()) {
    const known = providerOrder(metas, accounts);
    const order = activeProvider ? [activeProvider, ...known.filter((p) => p !== activeProvider)] : known;
    const out = [];
    for (const p of order) {
        const accts = accounts.filter((a) => a.provider === p);
        if (!accts.length) continue;
        if (out.length) out.push(seg(" ", "label"));
        out.push({ ...seg(`${displayName(metas, p)} `, "provider"), provider: p });
        if (p === "codex" && (!activeProvider || p === activeProvider)) {
            out.push(...codexPreview(accts, now));
        } else if (p === activeProvider && accts.length > 1) {
            accts.forEach((a, i) => {
                if (i > 0) out.push(seg(" / ", "label"));
                out.push(...accountSegments(a, now));
            });
        } else {
            const ok = accts.filter((a) => !a.error && a.windows.length);
            const worst = ok.sort((a, b) => minRemaining(a) - minRemaining(b))[0];
            out.push(...accountSegments(worst, now));
        }
    }
    return out;
}

function reportGroups(metas, accounts, now = Date.now()) {
    const groups = [];
    for (const provider of providerOrder(metas, accounts)) {
        const accts = accounts.filter((a) => a.provider === provider);
        if (!accts.length) continue;
        groups.push({
            provider,
            accounts: accts.map((a) => ({
                account: a.account,
                plan: a.plan,
                error: a.error,
                windows: a.error
                    ? []
                    : a.windows.map((w) => ({
                          label: w.label,
                          pct: pct(w.remainingPct),
                          remainingPct: w.remainingPct,
                          tone: toneFor(w.remainingPct),
                          reset: w.resetsAt && w.remainingPct < 99.5 ? formatReset(w.resetsAt, now) : undefined,
                          detail: w.detail,
                      })),
                stale: a.staleSince && !a.error ? `updated ${ago(a.staleSince, now)}` : undefined,
            })),
        });
    }
    return groups;
}

module.exports = {
    WARN_BELOW,
    CRITICAL_BELOW,
    providerForModel,
    displayName,
    formatReset,
    toneFor,
    compactSegments,
    reportGroups,
};
