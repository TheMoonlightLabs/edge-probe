import { validateSchema } from "./validator.js";

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[::1\]$/
];

export function isSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: "Invalid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }
  const host = parsed.hostname;
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { safe: false, reason: `Blocked private/loopback host: ${host}` };
  }
  return { safe: true, url: parsed.toString() };
}

export function inspectHeaders(headers) {
  const get = (name) => headers.get(name) || null;
  return {
    contentType: get("content-type"),
    cors: {
      allowOrigin: get("access-control-allow-origin"),
      allowMethods: get("access-control-allow-methods"),
      allowHeaders: get("access-control-allow-headers")
    },
    security: {
      strictTransportSecurity: get("strict-transport-security"),
      xContentTypeOptions: get("x-content-type-options"),
      xFrameOptions: get("x-frame-options")
    }
  };
}

export async function probeEndpoint(options, fetchImpl = globalThis.fetch) {
  const {
    url,
    method = "GET",
    expectStatus = 200,
    timeoutMs = 8000,
    schema = null,
    checkCors = false,
    allowPrivate = false
  } = options;

  if (!allowPrivate) {
    const check = isSafePublicUrl(url);
    if (!check.safe) {
      return {
        ok: false,
        url,
        error: check.reason,
        checks: { ssrfSafe: false }
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();

  try {
    const res = await fetchImpl(url, {
      method,
      signal: controller.signal,
      headers: { "User-Agent": "edge-probe/0.1.0" }
    });
    const latencyMs = Date.now() - start;
    const headersInfo = inspectHeaders(res.headers);
    const statusOk = res.status === expectStatus;
    const corsOk = !checkCors || Boolean(headersInfo.cors.allowOrigin);

    let bodyJson = null;
    let jsonParseError = null;
    const text = await res.text();
    if (text.length > 0 && (headersInfo.contentType || "").includes("json")) {
      try {
        bodyJson = JSON.parse(text);
      } catch (err) {
        jsonParseError = err.message;
      }
    }

    let schemaResult = { valid: true, errors: [] };
    if (schema) {
      if (bodyJson === null) {
        schemaResult = {
          valid: false,
          errors: [jsonParseError ? `Invalid JSON: ${jsonParseError}` : "Response body is not JSON"]
        };
      } else {
        schemaResult = validateSchema(bodyJson, schema);
      }
    }

    const ok = statusOk && corsOk && schemaResult.valid;
    return {
      ok,
      url,
      method,
      status: res.status,
      latencyMs,
      headers: headersInfo,
      checks: {
        statusOk,
        corsOk,
        schemaValid: schemaResult.valid
      },
      schemaErrors: schemaResult.errors
    };
  } catch (err) {
    return {
      ok: false,
      url,
      method,
      latencyMs: Date.now() - start,
      error: err.name === "AbortError" ? `Timeout after ${timeoutMs}ms` : err.message,
      checks: { statusOk: false, corsOk: false, schemaValid: false }
    };
  } finally {
    clearTimeout(timer);
  }
}
