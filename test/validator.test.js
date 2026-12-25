import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateSchema } from "../src/validator.js";

describe("validateSchema", () => {
  it("validates matching object with required fields and types", () => {
    const schema = {
      type: "object",
      required: ["ok", "count", "items"],
      properties: {
        ok: { type: "boolean" },
        count: { type: "integer", minimum: 0 },
        items: { type: "array", items: { type: "string", minLength: 2 } }
      }
    };
    const res = validateSchema({ ok: true, count: 2, items: ["alpha", "beta"] }, schema);
    assert.equal(res.valid, true);
    assert.deepEqual(res.errors, []);
  });

  it("reports missing required properties and type mismatches", () => {
    const schema = {
      type: "object",
      required: ["id", "status"],
      properties: {
        id: { type: "integer" },
        status: { type: "string", enum: ["up", "down"] }
      }
    };
    const res = validateSchema({ id: "abc", status: "unknown" }, schema);
    assert.equal(res.valid, false);
    assert.equal(res.errors.length, 2);
  });
});
