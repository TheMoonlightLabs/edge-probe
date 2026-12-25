import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSafePublicUrl, probeEndpoint } from "../src/probe.js";

describe("isSafePublicUrl", () => {
  it("blocks localhost and private IPv4 ranges", () => {
    assert.equal(isSafePublicUrl("http://localhost:8080/test").safe, false);
    assert.equal(isSafePublicUrl("http://127.0.0.1/").safe, false);
    assert.equal(isSafePublicUrl("http://169.254.169.254/latest/meta-data/").safe, false);
    assert.equal(isSafePublicUrl("https://api.github.com/").safe, true);
  });
});

describe("probeEndpoint", () => {
  it("validates status, CORS headers, and JSON schema", async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ ok: true, version: "1.0.0" }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "access-control-allow-origin": "*"
        }
      });

    const res = await probeEndpoint(
      {
        url: "https://example.com/health",
        expectStatus: 200,
        checkCors: true,
        schema: {
          type: "object",
          required: ["ok", "version"],
          properties: {
            ok: { type: "boolean" },
            version: { type: "string" }
          }
        }
      },
      mockFetch
    );

    assert.equal(res.ok, true);
    assert.equal(res.checks.statusOk, true);
    assert.equal(res.checks.corsOk, true);
    assert.equal(res.checks.schemaValid, true);
  });
});
