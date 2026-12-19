import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  AGGREGATION_TYPES,
  DATA_STATES,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  DIMENSIONS,
  FILTER_DIMENSIONS,
  FILTER_OPERATORS,
  GOOGLE_MAX_ROWS,
  SEARCH_TYPES,
  createGscService,
  formatSize,
} from "./gsc.ts";

const READONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const siteUrlSchema = z
  .string()
  .min(1)
  .describe("Exact Search Console property identifier, e.g. sc-domain:example.com or https://www.example.com/");

const service = createGscService();

const server = new McpServer({
  name: "gsc",
  version: "1.0.0",
});

async function runTool(fn: () => Promise<string>) {
  try {
    const text = await fn();
    return { content: [{ type: "text" as const, text }] };
  } catch (error: any) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: error?.message || String(error) }],
    };
  }
}

server.registerTool(
  "gsc_status",
  {
    title: "GSC Status",
    description: "Show local Google Search Console plugin setup status without exposing credentials.",
    annotations: { ...READONLY_ANNOTATIONS, openWorldHint: false },
  },
  () => runTool(() => service.status()),
);

server.registerTool(
  "gsc_list_sites",
  {
    title: "GSC Sites",
    description:
      "List Google Search Console properties visible to the configured service account and show which are locally allowlisted. This is the only GSC API tool that can run before a property is allowlisted.",
    annotations: READONLY_ANNOTATIONS,
  },
  () => runTool(() => service.listSites()),
);

server.registerTool(
  "gsc_search_analytics",
  {
    title: "GSC Search Analytics",
    description: `Query read-only Search Console performance data (clicks, impressions, CTR, and average position). Output is truncated to ${DEFAULT_MAX_LINES} lines or ${formatSize(DEFAULT_MAX_BYTES)}; use rowLimit and startRow to paginate. The property must be locally allowlisted.`,
    inputSchema: {
      siteUrl: siteUrlSchema,
      startDate: z.string().describe("Start date in YYYY-MM-DD format (inclusive)"),
      endDate: z.string().describe("End date in YYYY-MM-DD format (inclusive)"),
      dimensions: z
        .array(z.enum(DIMENSIONS))
        .max(7)
        .refine((items) => new Set(items).size === items.length, "dimensions must be unique")
        .optional()
        .describe("Dimensions in grouping order; omit for property totals"),
      searchType: z.enum(SEARCH_TYPES).optional().describe("Search result type; defaults to web"),
      aggregationType: z.enum(AGGREGATION_TYPES).optional(),
      dataState: z.enum(DATA_STATES).optional().describe("final for finalized data; all may include fresh data"),
      rowLimit: z
        .number()
        .int()
        .min(1)
        .max(GOOGLE_MAX_ROWS)
        .optional()
        .describe(`Rows to request (1-${GOOGLE_MAX_ROWS}); also limited by local config`),
      startRow: z.number().int().min(0).optional().describe("Zero-based pagination offset"),
      filterGroups: z
        .array(
          z.object({
            groupType: z.enum(["and"]).optional(),
            filters: z
              .array(
                z.object({
                  dimension: z.enum(FILTER_DIMENSIONS),
                  operator: z.enum(FILTER_OPERATORS),
                  expression: z.string().describe("Filter value or RE2 regular expression for regex operators"),
                }),
              )
              .min(1),
          }),
        )
        .optional()
        .describe("Dimension filters; Search Console currently combines groups with AND"),
    },
    annotations: READONLY_ANNOTATIONS,
  },
  (params) => runTool(() => service.searchAnalytics(params)),
);

server.registerTool(
  "gsc_inspect_url",
  {
    title: "GSC URL Inspection",
    description:
      "Inspect a URL's current Google index status using the read-only Search Console URL Inspection API. The containing property must be locally allowlisted.",
    inputSchema: {
      siteUrl: siteUrlSchema,
      inspectionUrl: z.string().min(1).describe("Fully qualified URL to inspect"),
      languageCode: z.string().optional().describe("Optional BCP-47 response language, e.g. en-US"),
    },
    annotations: READONLY_ANNOTATIONS,
  },
  (params) => runTool(() => service.inspectUrl(params)),
);

server.registerTool(
  "gsc_list_sitemaps",
  {
    title: "GSC Sitemaps",
    description: "List submitted sitemaps and their read-only status for an allowlisted Search Console property.",
    inputSchema: {
      siteUrl: siteUrlSchema,
      sitemapIndexUrl: z.string().optional().describe("Optional sitemap index URL used to filter child sitemaps"),
    },
    annotations: READONLY_ANNOTATIONS,
  },
  (params) => runTool(() => service.listSitemaps(params)),
);

const transport = new StdioServerTransport();
await server.connect(transport);
