#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { probeEndpoint } from "./probe.js";

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    url: null,
    method: "GET",
    expectStatus: 200,
    checkCors: false,
    json: false,
    schemaPath: null,
    allowPrivate: false
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--method" && args[i + 1]) opts.method = args[++i].toUpperCase();
    else if (a === "--expect-status" && args[i + 1]) opts.expectStatus = Number(args[++i]);
    else if (a === "--schema" && args[i + 1]) opts.schemaPath = args[++i];
    else if (a === "--check-cors") opts.checkCors = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--allow-private") opts.allowPrivate = true;
    else if (!a.startsWith("--") && !opts.url) opts.url = a;
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.url) {
    console.error("Usage: edge-probe <url> [--method GET] [--expect-status 200] [--schema file.json] [--check-cors] [--json]");
    process.exit(2);
  }

  let schema = null;
  if (opts.schemaPath) {
    schema = JSON.parse(readFileSync(opts.schemaPath, "utf8"));
  }

  const result = await probeEndpoint({
    url: opts.url,
    method: opts.method,
    expectStatus: opts.expectStatus,
    schema,
    checkCors: opts.checkCors,
    allowPrivate: opts.allowPrivate
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const icon = result.ok ? "PASS" : "FAIL";
    console.log(`[${icon}] ${result.method || "GET"} ${result.url} -> status=${result.status ?? "ERR"} latency=${result.latencyMs ?? 0}ms`);
    if (result.error) console.error(`  error: ${result.error}`);
    if (result.schemaErrors?.length) {
      for (const e of result.schemaErrors) console.error(`  schema: ${e}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

main();
