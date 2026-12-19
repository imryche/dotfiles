import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  assertAllowed,
  formatOutput,
  loadConfig,
  parseIsoDate,
  truncateHead,
  validateDateRange,
} from "./gsc.ts";

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), "agy-gsc-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("loadConfig validates required fields, deduplicates allowedSites, and resolves env overrides", async () => {
  await withTempDir(async (dir) => {
    const credFile = join(dir, "creds.json");
    const configFile = join(dir, "config.json");
    await writeFile(credFile, "{}");
    await writeFile(
      configFile,
      JSON.stringify({
        credentialsFile: credFile,
        allowedSites: ["sc-domain:example.com", "sc-domain:example.com", "https://example.com/"],
        maxRowsPerRequest: 2000,
        maxDateRangeDays: 90,
      }),
    );

    const config = await loadConfig({ GSC_CONFIG_FILE: configFile });
    assert.equal(config.credentialsFile, credFile);
    assert.deepEqual(config.allowedSites, ["sc-domain:example.com", "https://example.com/"]);
    assert.equal(config.maxRowsPerRequest, 2000);
    assert.equal(config.maxDateRangeDays, 90);
  });
});

test("loadConfig rejects missing credentials and invalid allowedSites", async () => {
  await withTempDir(async (dir) => {
    const configFile = join(dir, "config.json");
    await writeFile(configFile, JSON.stringify({ allowedSites: [] }));
    await assert.rejects(() => loadConfig({ GSC_CONFIG_FILE: configFile }), /No service-account credential file/);

    const credFile = join(dir, "creds.json");
    await writeFile(credFile, "{}");
    await writeFile(configFile, JSON.stringify({ credentialsFile: credFile, allowedSites: [""] }));
    await assert.rejects(() => loadConfig({ GSC_CONFIG_FILE: configFile }), /allowedSites must be an array/);
  });
});

test("assertAllowed enforces exact allowlist membership", () => {
  const config = {
    credentialsFile: "/tmp/creds.json",
    allowedSites: ["sc-domain:example.com"],
    maxRowsPerRequest: 5000,
    maxDateRangeDays: 550,
    configFile: "/tmp/config.json",
  };
  assert.doesNotThrow(() => assertAllowed(config, "sc-domain:example.com"));
  assert.throws(() => assertAllowed(config, "https://example.com/"), /not allowlisted/);
});

test("parseIsoDate and validateDateRange validate calendar dates and bounds", () => {
  assert.equal(parseIsoDate("2026-02-28", "startDate").toISOString().slice(0, 10), "2026-02-28");
  assert.throws(() => parseIsoDate("2026-02-30", "startDate"), /not a valid calendar date/);
  assert.throws(() => parseIsoDate("2026/02/01", "startDate"), /YYYY-MM-DD/);

  assert.doesNotThrow(() => validateDateRange("2026-01-01", "2026-01-10", 10));
  assert.throws(() => validateDateRange("2026-01-10", "2026-01-01", 10), /must not be before/);
  assert.throws(() => validateDateRange("2026-01-01", "2026-01-11", 10), /at most 10/);
});

test("truncateHead and formatOutput enforce line/byte caps with pagination notice", () => {
  const small = truncateHead("a\nb\nc", { maxLines: 10, maxBytes: 100 });
  assert.equal(small.truncated, false);
  assert.equal(small.content, "a\nb\nc");

  const lines = Array.from({ length: 10 }, (_, i) => `line-${i}`).join("\n");
  const capped = truncateHead(lines, { maxLines: 3, maxBytes: 1024 });
  assert.equal(capped.truncated, true);
  assert.equal(capped.outputLines, 3);
  assert.equal(capped.totalLines, 10);

  const bigPayload = { rows: Array.from({ length: 1000 }, (_, i) => ({ keys: [`query-${i}`], clicks: i })) };
  const formatted = formatOutput(bigPayload);
  assert.match(formatted, /Output truncated to/);
  assert.match(formatted, /No full-data temp file was written/);
});

test("MCP stdio server exposes all 5 GSC tools and handles gsc_status + allowlist errors", async () => {
  await withTempDir(async (dir) => {
    const credFile = join(dir, "creds.json");
    const configFile = join(dir, "config.json");
    await writeFile(credFile, "{}");
    await writeFile(
      configFile,
      JSON.stringify({
        credentialsFile: credFile,
        allowedSites: ["sc-domain:example.com"],
        maxRowsPerRequest: 1000,
        maxDateRangeDays: 30,
      }),
    );

    const serverPath = new URL("./server.ts", import.meta.url).pathname;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      env: { ...process.env, GSC_CONFIG_FILE: configFile },
    });
    const client = new Client({ name: "gsc-test-client", version: "1.0.0" });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name).sort(),
        ["gsc_inspect_url", "gsc_list_sitemaps", "gsc_list_sites", "gsc_search_analytics", "gsc_status"],
      );

      const statusRes = await client.callTool({ name: "gsc_status", arguments: {} });
      assert.equal(statusRes.isError ?? false, false);
      const parsedStatus = JSON.parse(statusRes.content[0].text);
      assert.equal(parsedStatus.ready, true);
      assert.equal(parsedStatus.allowedSitesCount, 1);
      assert.equal(parsedStatus.maxRowsPerRequest, 1000);

      const blockedRes = await client.callTool({
        name: "gsc_list_sitemaps",
        arguments: { siteUrl: "https://not-allowed.example/" },
      });
      assert.equal(blockedRes.isError, true);
      assert.match(blockedRes.content[0].text, /not allowlisted/);
    } finally {
      await client.close();
    }
  });
});
