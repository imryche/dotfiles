import { access, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { google } from "googleapis";

export const READONLY_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const DEFAULT_CONFIG_FILE = "~/.config/pi-google/search-console.json";
export const DEFAULT_MAX_ROWS = 5_000;
export const GOOGLE_MAX_ROWS = 25_000;
export const DEFAULT_MAX_DATE_RANGE_DAYS = 550;
export const DEFAULT_MAX_LINES = 2_000;
export const DEFAULT_MAX_BYTES = 50 * 1024;

export const DIMENSIONS = ["date", "query", "page", "country", "device", "searchAppearance", "hour"] as const;
export const SEARCH_TYPES = ["web", "image", "video", "news", "discover", "googleNews"] as const;
export const AGGREGATION_TYPES = ["auto", "byProperty", "byPage", "newsShowcasePanel"] as const;
export const DATA_STATES = ["final", "all", "hourly_all"] as const;
export const FILTER_DIMENSIONS = ["query", "page", "country", "device", "searchAppearance"] as const;
export const FILTER_OPERATORS = [
  "contains",
  "equals",
  "notContains",
  "notEquals",
  "includingRegex",
  "excludingRegex",
] as const;

export interface GscConfig {
  credentialsFile: string;
  allowedSites: string[];
  maxRowsPerRequest: number;
  maxDateRangeDays: number;
  configFile: string;
}

export interface GscRuntime {
  config: GscConfig;
  webmasters: ReturnType<typeof google.webmasters>;
  searchconsole: ReturnType<typeof google.searchconsole>;
}

export interface SearchAnalyticsInput {
  siteUrl: string;
  startDate: string;
  endDate: string;
  dimensions?: (typeof DIMENSIONS)[number][];
  searchType?: (typeof SEARCH_TYPES)[number];
  aggregationType?: (typeof AGGREGATION_TYPES)[number];
  dataState?: (typeof DATA_STATES)[number];
  rowLimit?: number;
  startRow?: number;
  filterGroups?: Array<{
    groupType?: "and";
    filters: Array<{
      dimension: (typeof FILTER_DIMENSIONS)[number];
      operator: (typeof FILTER_OPERATORS)[number];
      expression: string;
    }>;
  }>;
}

export interface InspectUrlInput {
  siteUrl: string;
  inspectionUrl: string;
  languageCode?: string;
}

export interface ListSitemapsInput {
  siteUrl: string;
  sitemapIndexUrl?: string;
}

export interface TruncationResult {
  content: string;
  truncated: boolean;
  outputLines: number;
  totalLines: number;
  outputBytes: number;
  totalBytes: number;
}

export function expandHome(filePath: string): string {
  if (filePath === "~") return homedir();
  if (filePath.startsWith("~/")) return resolve(homedir(), filePath.slice(2));
  return resolve(filePath);
}

function positiveInteger(value: unknown, fallback: number, maximum?: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || Number(value) < 1 || (maximum !== undefined && Number(value) > maximum)) {
    throw new Error(`Expected a positive integer${maximum ? ` no greater than ${maximum}` : ""}, got ${String(value)}`);
  }
  return Number(value);
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<GscConfig> {
  const configFile = expandHome(env.GSC_CONFIG_FILE || DEFAULT_CONFIG_FILE);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(configFile, "utf8"));
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      throw new Error(`Search Console config not found at ${configFile}.`);
    }
    throw new Error(`Cannot read Search Console config ${configFile}: ${error?.message || String(error)}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Search Console config ${configFile} must contain a JSON object`);
  }

  const raw = parsed as Record<string, unknown>;
  const credentialsSetting =
    env.GSC_SERVICE_ACCOUNT_FILE ||
    (typeof raw.credentialsFile === "string" ? raw.credentialsFile : "") ||
    env.GOOGLE_APPLICATION_CREDENTIALS;

  if (!credentialsSetting) {
    throw new Error(
      "No service-account credential file configured. Set credentialsFile in the GSC config or GSC_SERVICE_ACCOUNT_FILE.",
    );
  }

  if (!Array.isArray(raw.allowedSites) || !raw.allowedSites.every((site) => typeof site === "string" && site.length > 0)) {
    throw new Error("allowedSites must be an array of exact, non-empty Search Console property identifiers");
  }

  const credentialsFile = expandHome(credentialsSetting);
  try {
    await access(credentialsFile);
  } catch {
    throw new Error(`Service-account credential file is not readable: ${credentialsFile}`);
  }

  return {
    credentialsFile,
    allowedSites: [...new Set(raw.allowedSites as string[])],
    maxRowsPerRequest: positiveInteger(raw.maxRowsPerRequest, DEFAULT_MAX_ROWS, GOOGLE_MAX_ROWS),
    maxDateRangeDays: positiveInteger(raw.maxDateRangeDays, DEFAULT_MAX_DATE_RANGE_DAYS),
    configFile,
  };
}

export function assertAllowed(config: GscConfig, siteUrl: string): void {
  if (!config.allowedSites.includes(siteUrl)) {
    throw new Error(
      `Search Console property is not allowlisted: ${siteUrl}. Add the exact identifier to allowedSites in ${config.configFile}.`,
    );
  }
}

export function parseIsoDate(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${field} must use YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${field} is not a valid calendar date: ${value}`);
  }
  return date;
}

export function validateDateRange(startDate: string, endDate: string, maxDays: number): void {
  const start = parseIsoDate(startDate, "startDate");
  const end = parseIsoDate(endDate, "endDate");
  const days = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days < 1) throw new Error("endDate must not be before startDate");
  if (days > maxDays) {
    throw new Error(`Requested ${days} days; local configuration allows at most ${maxDays}`);
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function truncateHead(
  text: string,
  limits: { maxLines?: number; maxBytes?: number } = {},
): TruncationResult {
  const maxLines = limits.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(text, "utf8");
  const lines = text.split("\n");
  const totalLines = lines.length;

  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return {
      content: text,
      truncated: false,
      outputLines: totalLines,
      totalLines,
      outputBytes: totalBytes,
      totalBytes,
    };
  }

  const kept: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    if (kept.length >= maxLines) break;
    const sepBytes = kept.length > 0 ? 1 : 0;
    const lineBytes = Buffer.byteLength(line, "utf8");
    if (bytes + sepBytes + lineBytes > maxBytes) {
      if (kept.length === 0) {
        const slice = Buffer.from(line, "utf8").subarray(0, maxBytes).toString("utf8");
        kept.push(slice);
        bytes = Buffer.byteLength(slice, "utf8");
      }
      break;
    }
    kept.push(line);
    bytes += sepBytes + lineBytes;
  }

  return {
    content: kept.join("\n"),
    truncated: true,
    outputLines: kept.length,
    totalLines,
    outputBytes: bytes,
    totalBytes,
  };
}

export function formatOutput(payload: unknown): string {
  const serialized = JSON.stringify(payload, null, 2);
  const truncation = truncateHead(serialized);
  if (!truncation.truncated) return truncation.content;

  return (
    truncation.content +
    `\n\n[Output truncated to ${truncation.outputLines} lines / ${formatSize(truncation.outputBytes)} ` +
    `(from ${truncation.totalLines} lines / ${formatSize(truncation.totalBytes)}). ` +
    "No full-data temp file was written. Request fewer rows or paginate with startRow.]"
  );
}

export function apiError(operation: string, error: any): Error {
  const message =
    error?.response?.data?.error?.message ||
    error?.errors?.[0]?.message ||
    error?.message ||
    String(error);
  return new Error(`${operation} failed: ${message}`);
}

export function createGscService(env: NodeJS.ProcessEnv = process.env) {
  let cachedKey: string | undefined;
  let cachedRuntime: Promise<GscRuntime> | undefined;

  async function getRuntime(): Promise<GscRuntime> {
    const config = await loadConfig(env);
    const [configStat, credStat] = await Promise.all([stat(config.configFile), stat(config.credentialsFile)]);
    const key = `${config.configFile}:${configStat.mtimeMs}:${config.credentialsFile}:${credStat.mtimeMs}`;

    if (cachedKey === key && cachedRuntime) {
      return cachedRuntime;
    }

    cachedKey = key;
    cachedRuntime = (async () => {
      const { google: googleApi } = await import("googleapis");
      const auth = new googleApi.auth.GoogleAuth({
        keyFile: config.credentialsFile,
        scopes: [READONLY_SCOPE],
      });
      return {
        config,
        webmasters: googleApi.webmasters({ version: "v3", auth }),
        searchconsole: googleApi.searchconsole({ version: "v1", auth }),
      };
    })().catch((error) => {
      cachedKey = undefined;
      cachedRuntime = undefined;
      throw error;
    });

    return cachedRuntime;
  }

  return {
    async status() {
      const config = await loadConfig(env);
      return formatOutput({
        ready: true,
        configFile: config.configFile,
        allowedSitesCount: config.allowedSites.length,
        allowedSites: config.allowedSites,
        maxRowsPerRequest: config.maxRowsPerRequest,
        maxDateRangeDays: config.maxDateRangeDays,
      });
    },

    async listSites() {
      const { config, webmasters } = await getRuntime();
      try {
        const response = await webmasters.sites.list();
        const sites = (response.data.siteEntry || []).map((site) => ({
          siteUrl: site.siteUrl,
          permissionLevel: site.permissionLevel,
          allowed: typeof site.siteUrl === "string" && config.allowedSites.includes(site.siteUrl),
        }));
        return formatOutput({ sites, count: sites.length });
      } catch (error) {
        throw apiError("Listing Search Console properties", error);
      }
    },

    async searchAnalytics(params: SearchAnalyticsInput) {
      const { config, webmasters } = await getRuntime();
      assertAllowed(config, params.siteUrl);
      validateDateRange(params.startDate, params.endDate, config.maxDateRangeDays);

      const rowLimit = params.rowLimit ?? Math.min(1_000, config.maxRowsPerRequest);
      if (rowLimit > config.maxRowsPerRequest) {
        throw new Error(`rowLimit ${rowLimit} exceeds the local maximum of ${config.maxRowsPerRequest}`);
      }
      const startRow = params.startRow ?? 0;

      const requestBody: Record<string, unknown> = {
        startDate: params.startDate,
        endDate: params.endDate,
        rowLimit,
        startRow,
      };
      if (params.dimensions !== undefined) requestBody.dimensions = params.dimensions;
      if (params.searchType !== undefined) requestBody.type = params.searchType;
      if (params.aggregationType !== undefined) requestBody.aggregationType = params.aggregationType;
      if (params.dataState !== undefined) requestBody.dataState = params.dataState;
      if (params.filterGroups !== undefined) {
        requestBody.dimensionFilterGroups = params.filterGroups.map((group) => ({
          groupType: group.groupType ?? "and",
          filters: group.filters,
        }));
      }

      try {
        const response = await webmasters.searchanalytics.query({
          siteUrl: params.siteUrl,
          requestBody,
        });
        const rows = response.data.rows || [];
        return formatOutput({
          siteUrl: params.siteUrl,
          startDate: params.startDate,
          endDate: params.endDate,
          dimensions: params.dimensions || [],
          responseAggregationType: response.data.responseAggregationType,
          rowCount: rows.length,
          startRow,
          requestedRowLimit: rowLimit,
          nextStartRow: rows.length === rowLimit ? startRow + rows.length : null,
          rows: rows.map((row) => ({
            keys: row.keys,
            clicks: row.clicks,
            impressions: row.impressions,
            ctr: row.ctr,
            position: row.position,
          })),
        });
      } catch (error) {
        throw apiError("Search Analytics query", error);
      }
    },

    async inspectUrl(params: InspectUrlInput) {
      const { config, searchconsole } = await getRuntime();
      assertAllowed(config, params.siteUrl);

      let inspectionUrl: URL;
      try {
        inspectionUrl = new URL(params.inspectionUrl);
      } catch {
        throw new Error(`inspectionUrl is not a valid absolute URL: ${params.inspectionUrl}`);
      }
      if (inspectionUrl.protocol !== "http:" && inspectionUrl.protocol !== "https:") {
        throw new Error("inspectionUrl must use http or https");
      }

      try {
        const response = await searchconsole.urlInspection.index.inspect({
          requestBody: {
            siteUrl: params.siteUrl,
            inspectionUrl: inspectionUrl.toString(),
            ...(params.languageCode ? { languageCode: params.languageCode } : {}),
          },
        });
        return formatOutput(response.data);
      } catch (error) {
        throw apiError("URL Inspection", error);
      }
    },

    async listSitemaps(params: ListSitemapsInput) {
      const { config, webmasters } = await getRuntime();
      assertAllowed(config, params.siteUrl);

      try {
        const response = await webmasters.sitemaps.list({
          siteUrl: params.siteUrl,
          ...(params.sitemapIndexUrl ? { sitemapIndex: params.sitemapIndexUrl } : {}),
        });
        const sitemaps = response.data.sitemap || [];
        return formatOutput({ siteUrl: params.siteUrl, count: sitemaps.length, sitemaps });
      } catch (error) {
        throw apiError("Listing sitemaps", error);
      }
    },
  };
}
