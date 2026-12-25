const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE"
};

const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const DEFAULT_PAY_TO = "0x000000000000000000000000000000000000dEaD";

function encodeBase64Json(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Json(b64) {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function buildBatchPaymentRequired(resourceUrl, env = {}) {
  const payTo = env.X402_PAY_TO || DEFAULT_PAY_TO;
  const network = env.X402_NETWORK || "eip155:84532";
  const amount = env.X402_BATCH_AMOUNT_ATOMIC || "2000"; // $0.002 USDC
  return {
    x402Version: 2,
    error: "Payment required for POST /batch (up to 10 parallel probes)",
    resource: {
      url: resourceUrl,
      description: "Batch HTTP/JSON contract & health probes (up to 10 targets)",
      mimeType: "application/json"
    },
    accepts: [
      {
        scheme: "exact",
        network,
        amount,
        maxAmountRequired: amount,
        asset: env.X402_ASSET || BASE_SEPOLIA_USDC,
        payTo,
        maxTimeoutSeconds: 60,
        extra: { name: "USDC", version: "2" }
      }
    ]
  };
}

async function runSingleProbe(body, fetchImpl = fetch) {
  const check = isSafePublicUrl(body?.url);
  if (!check.safe) {
    return { ok: false, url: body?.url || null, error: check.reason, statusCode: 400 };
  }
  const expectStatus = typeof body.expectStatus === "number" ? body.expectStatus : 200;
  const checkCors = Boolean(body.checkCors);
  const schema = body.schema || null;
  const start = Date.now();
  try {
    const res = await fetchImpl(check.url, {
      method: body.method || "GET",
      headers: { "User-Agent": "edge-probe-worker/0.1.0" }
    });
    const latencyMs = Date.now() - start;
    const allowOrigin = res.headers.get("access-control-allow-origin");
    const contentType = res.headers.get("content-type") || "";
    const statusOk = res.status === expectStatus;
    const corsOk = !checkCors || Boolean(allowOrigin);
    let schemaResult = { valid: true, errors: [] };
    if (schema) {
      const text = await res.text();
      try {
        schemaResult = validateSchema(JSON.parse(text), schema);
      } catch (e) {
        schemaResult = { valid: false, errors: [`Invalid JSON response: ${e.message}`] };
      }
    }
    return {
      ok: statusOk && corsOk && schemaResult.valid,
      url: check.url,
      status: res.status,
      latencyMs,
      headers: { contentType, allowOrigin },
      checks: { statusOk, corsOk, schemaValid: schemaResult.valid },
      schemaErrors: schemaResult.errors
    };
  } catch (err) {
    return { ok: false, url: check.url, latencyMs: Date.now() - start, error: err.message, statusCode: 502 };
  }
}

const PRIVATE_HOSTS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[::1\]$/
];

function isSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: "Invalid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }
  if (PRIVATE_HOSTS.some((re) => re.test(parsed.hostname))) {
    return { safe: false, reason: `Blocked private host: ${parsed.hostname}` };
  }
  return { safe: true, url: parsed.toString() };
}

function validateSchema(data, schema, path = "$") {
  const errors = [];
  if (!schema || typeof schema !== "object") return { valid: true, errors };
  if (schema.type) {
    const actual = Array.isArray(data) ? "array" : data === null ? "null" : typeof data;
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok = allowed.some((t) => (t === "integer" ? typeof data === "number" && Number.isInteger(data) : actual === t));
    if (!ok) {
      errors.push(`${path}: expected ${allowed.join("|")}, got ${actual}`);
      return { valid: false, errors };
    }
  }
  if (Array.isArray(data) && schema.items) {
    data.forEach((item, i) => errors.push(...validateSchema(item, schema.items, `${path}[${i}]`).errors));
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    for (const key of schema.required || []) {
      if (!(key in data)) errors.push(`${path}: missing required "${key}"`);
    }
    for (const [k, prop] of Object.entries(schema.properties || {})) {
      if (k in data) errors.push(...validateSchema(data[k], prop, `${path}.${k}`).errors);
    }
  }
  return { valid: errors.length === 0, errors };
}

export default {
  async fetch(request, env = {}, _ctx = null, fetchImpl = fetch) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return Response.json(
        {
          service: "edge-probe",
          version: "0.2.0",
          endpoints: {
            "GET /": "Service metadata",
            "GET /.well-known/x402": "x402 payment manifest for paid batch tier",
            "POST /probe": "Free single-target HTTP/JSON contract & health probe",
            "POST /batch": "Paid x402/Bearer batch probe (up to 10 targets in parallel)"
          }
        },
        { headers: CORS_HEADERS }
      );
    }

    if (request.method === "GET" && url.pathname === "/.well-known/x402") {
      const pr = buildBatchPaymentRequired(`${url.origin}/batch`, env);
      return Response.json(
        {
          x402Version: 2,
          service: "edge-probe",
          facilitator: env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL,
          freeEndpoints: ["GET /", "POST /probe"],
          paidEndpoints: [{ route: "POST /batch", accepts: pr.accepts }]
        },
        { headers: CORS_HEADERS }
      );
    }

    if (request.method === "POST" && url.pathname === "/batch") {
      const pr = buildBatchPaymentRequired(request.url, env);
      const auth = request.headers.get("Authorization") || "";
      const apiKeyOk = Boolean(env.EDGE_PROBE_API_KEY && auth === `Bearer ${env.EDGE_PROBE_API_KEY}`);
      let settledHeader = null;

      if (!apiKeyOk) {
        const rawPay =
          request.headers.get("PAYMENT-SIGNATURE") ||
          request.headers.get("X-PAYMENT");
        if (!rawPay) {
          return new Response(JSON.stringify(pr, null, 2), {
            status: 402,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "PAYMENT-REQUIRED": encodeBase64Json(pr),
              ...CORS_HEADERS
            }
          });
        }
        let paymentPayload;
        try {
          paymentPayload = decodeBase64Json(rawPay);
        } catch (err) {
          return Response.json(
            { ...pr, error: `Invalid payment header: ${err.message}` },
            { status: 402, headers: { "PAYMENT-REQUIRED": encodeBase64Json(pr), ...CORS_HEADERS } }
          );
        }
        const facilitator = (env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL).replace(/\/+$/, "");
        const verRes = await fetchImpl(`${facilitator}/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            x402Version: paymentPayload.x402Version ?? 2,
            paymentPayload,
            paymentRequirements: pr.accepts[0]
          })
        });
        const verData = await verRes.json().catch(() => ({}));
        if (!verRes.ok || !verData.isValid) {
          return Response.json(
            { ...pr, error: `Payment verification failed: ${verData.invalidReason || verRes.status}` },
            { status: 402, headers: { "PAYMENT-REQUIRED": encodeBase64Json(pr), ...CORS_HEADERS } }
          );
        }
        const settleRes = await fetchImpl(`${facilitator}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            x402Version: paymentPayload.x402Version ?? 2,
            paymentPayload,
            paymentRequirements: pr.accepts[0]
          })
        });
        const settleData = await settleRes.json().catch(() => ({}));
        if (!settleRes.ok || !settleData.success) {
          return Response.json(
            { ok: false, error: `Payment settlement failed: ${settleData.errorReason || settleRes.status}` },
            { status: 402, headers: CORS_HEADERS }
          );
        }
        settledHeader = encodeBase64Json({
          success: true,
          transaction: settleData.transaction || settleData.txHash || null,
          network: settleData.network || pr.accepts[0].network
        });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers: CORS_HEADERS });
      }
      if (!Array.isArray(body?.targets) || body.targets.length === 0 || body.targets.length > 10) {
        return Response.json(
          { ok: false, error: "Provide `targets` array with 1..10 probe specs" },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const results = await Promise.all(body.targets.map((t) => runSingleProbe(t, fetchImpl)));
      const passed = results.filter((r) => r.ok).length;
      const headers = { ...CORS_HEADERS };
      if (settledHeader) {
        headers["PAYMENT-RESPONSE"] = settledHeader;
        headers["X-PAYMENT-RESPONSE"] = settledHeader;
      }
      return Response.json(
        { ok: passed === results.length, total: results.length, passed, failed: results.length - passed, results },
        { headers }
      );
    }

    if (request.method === "POST" && url.pathname === "/probe") {
      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers: CORS_HEADERS });
      }

      const targetUrl = body?.url;
      const check = isSafePublicUrl(targetUrl);
      if (!check.safe) {
        return Response.json({ ok: false, error: check.reason }, { status: 400, headers: CORS_HEADERS });
      }

      const expectStatus = typeof body.expectStatus === "number" ? body.expectStatus : 200;
      const checkCors = Boolean(body.checkCors);
      const schema = body.schema || null;
      const start = Date.now();

      try {
        const res = await fetch(check.url, {
          method: body.method || "GET",
          headers: { "User-Agent": "edge-probe-worker/0.1.0" }
        });
        const latencyMs = Date.now() - start;
        const allowOrigin = res.headers.get("access-control-allow-origin");
        const contentType = res.headers.get("content-type") || "";
        const statusOk = res.status === expectStatus;
        const corsOk = !checkCors || Boolean(allowOrigin);

        let schemaResult = { valid: true, errors: [] };
        if (schema) {
          const text = await res.text();
          try {
            const parsed = JSON.parse(text);
            schemaResult = validateSchema(parsed, schema);
          } catch (e) {
            schemaResult = { valid: false, errors: [`Invalid JSON response: ${e.message}`] };
          }
        }

        return Response.json(
          {
            ok: statusOk && corsOk && schemaResult.valid,
            url: check.url,
            status: res.status,
            latencyMs,
            headers: { contentType, allowOrigin },
            checks: { statusOk, corsOk, schemaValid: schemaResult.valid },
            schemaErrors: schemaResult.errors
          },
          { headers: CORS_HEADERS }
        );
      } catch (err) {
        return Response.json(
          { ok: false, url: check.url, latencyMs: Date.now() - start, error: err.message },
          { status: 502, headers: CORS_HEADERS }
        );
      }
    }

    return Response.json({ error: "Not found" }, { status: 404, headers: CORS_HEADERS });
  }
};
