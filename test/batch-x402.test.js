import { describe, it } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

function encodeB64(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

describe("edge-probe x402 paid batch tier", () => {
  it("exposes /.well-known/x402 manifest", async () => {
    const res = await worker.fetch(new Request("https://edge-probe.test/.well-known/x402"));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.x402Version, 2);
    assert.equal(data.paidEndpoints[0].route, "POST /batch");
  });

  it("returns 402 Payment Required with PAYMENT-REQUIRED header when unpaid", async () => {
    const res = await worker.fetch(
      new Request("https://edge-probe.test/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targets: [{ url: "https://example.com" }] })
      })
    );
    assert.equal(res.status, 402);
    assert.ok(res.headers.get("PAYMENT-REQUIRED"));
  });

  it("unlocks POST /batch via verified x402 PAYMENT-SIGNATURE and runs parallel probes", async () => {
    const mockFetch = async (url) => {
      if (url.endsWith("/verify")) {
        return new Response(JSON.stringify({ isValid: true, payer: "0xBuyer" }), { status: 200 });
      }
      if (url.endsWith("/settle")) {
        return new Response(JSON.stringify({ success: true, transaction: "0xTx123", network: "eip155:84532" }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
    };

    const payHeader = encodeB64({ x402Version: 2, scheme: "exact", payload: { sig: "0x1" } });
    const res = await worker.fetch(
      new Request("https://edge-probe.test/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({
          targets: [
            { url: "https://api.a.test/health", checkCors: true },
            { url: "https://api.b.test/health", expectStatus: 200 }
          ]
        })
      }),
      {},
      null,
      mockFetch
    );
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("PAYMENT-RESPONSE"));
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.total, 2);
    assert.equal(data.passed, 2);
  });

  it("also unlocks POST /batch via owner-configured Bearer API key (Stripe/prepaid)", async () => {
    const mockFetch = async () => new Response("ok", { status: 200 });
    const res = await worker.fetch(
      new Request("https://edge-probe.test/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer sk_owner_key" },
        body: JSON.stringify({ targets: [{ url: "https://api.a.test/health" }] })
      }),
      { EDGE_PROBE_API_KEY: "sk_owner_key" },
      null,
      mockFetch
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.passed, 1);
  });
});
