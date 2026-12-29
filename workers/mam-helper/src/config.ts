import type { S3Settings } from "./s3-store.ts";

export interface HelperConfig {
  mamId: string;
  mamUrl: string;
  /** Where to report the address of this server, or null to leave that alone. */
  dynamicIpUrl: string | null;
  /** Keeps the newest MyAnonamouse cookie across restarts. */
  dataDir: string;
  qbittorrent: { url: string; username: string; password: string; category: string };
  s3: S3Settings;
  /** The folder in the bucket shared with BookOrbit, ending in a slash. */
  folder: string;
  /** Opened once a download has ended, which wakes a sleeping server. */
  bookorbitUrl: string | null;
  /** Also open it once a day, so checks for new books run on a server that sleeps. */
  dailyWake: boolean;
  pollMs: number;
}

export function readConfig(env: NodeJS.ProcessEnv): HelperConfig {
  const missing: string[] = [];
  const optional = (name: string) => env[name]?.trim() || null;
  const required = (name: string) => {
    const value = optional(name);
    if (!value) missing.push(name);
    return value ?? "";
  };
  const withoutSlash = (url: string) => url.replace(/\/+$/, "");
  const region = optional("AWS_REGION") ?? "us-east-1";
  const base = (optional("S3_BASE_FOLDER") ?? "siva/data").split("/").filter(Boolean).join("/");
  const config: HelperConfig = {
    mamId: required("MAM_ID").replace(/^mam_id=/, ""),
    mamUrl: withoutSlash(optional("MAM_URL") ?? "https://www.myanonamouse.net"),
    dynamicIpUrl: /^(1|true|yes|on)$/i.test(optional("MAM_DYNAMIC_IP") ?? "")
      ? withoutSlash(optional("MAM_IP_URL") ?? "https://t.myanonamouse.net")
      : null,
    dataDir: optional("DATA_DIR") ?? "/data",
    qbittorrent: {
      url: withoutSlash(required("QBITTORRENT_URL")),
      username: optional("QBITTORRENT_USERNAME") ?? "",
      password: optional("QBITTORRENT_PASSWORD") ?? "",
      category: optional("QBITTORRENT_CATEGORY") ?? "books",
    },
    s3: {
      bucket: required("S3_BUCKET_NAME"),
      region,
      endpoint: withoutSlash(optional("S3_ENDPOINT") ?? `https://s3.${region}.amazonaws.com`),
      accessKeyId: required("AWS_ACCESS_KEY_ID"),
      secretAccessKey: required("AWS_SECRET_ACCESS_KEY"),
    },
    folder: `${base}/downloads/`,
    bookorbitUrl: optional("BOOKORBIT_URL"),
    dailyWake: !/^(0|false|no|off)$/i.test(optional("BOOKORBIT_DAILY_WAKE") ?? ""),
    pollMs: Math.max(1, Number(optional("POLL_SECONDS")) || 3) * 1000,
  };
  if (missing.length > 0) throw new Error(`Set ${missing.join(", ")}`);
  return config;
}
