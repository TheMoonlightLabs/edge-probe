const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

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
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return Response.json(
        {
          service: "edge-probe",
          version: "0.1.0",
          endpoints: {
            "GET /": "Service metadata",
            "POST /probe": "Probe a public HTTP/JSON endpoint ({ url, expectStatus?, checkCors?, schema? })"
          }
        },
        { headers: CORS_HEADERS }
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
