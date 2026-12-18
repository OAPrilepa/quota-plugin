import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// Desktop and the shared service can start without the shell wrapper.
function localQuotaKey(url: string): string | undefined {
  if (url !== "http://127.0.0.1:8317") return undefined
  try {
    return readFileSync(join(homedir(), ".config/codex-proxy/quota-api-key"), "utf8").trim() || undefined
  } catch {
    return undefined
  }
}

export interface Config {
  url: string | undefined
  key: string | undefined
  refreshSec: number
}

export function loadConfig(
  options: Readonly<Record<string, any>> = {},
  env: Record<string, string | undefined> = process.env,
): Config {
  const rawUrl = (typeof options.url === "string" && options.url) || env.CPA_URL || ""
  const refresh = Number(options.refreshSec)
  const url = rawUrl.replace(/\/+$/, "")
  return {
    url: url || undefined,
    key: env.CPA_QUOTA_KEY || localQuotaKey(url),
    refreshSec: Number.isFinite(refresh) && refresh >= 30 ? refresh : 300,
  }
}
