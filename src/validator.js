/**
 * Lightweight zero-dependency JSON contract validator.
 * Supports: type, required, properties, items, enum, minLength, maxLength, minimum, maximum, pattern.
 */

export function validateSchema(data, schema, path = "$") {
  const errors = [];
  if (!schema || typeof schema !== "object") {
    return { valid: true, errors };
  }

  if (schema.type) {
    const actualType = Array.isArray(data)
      ? "array"
      : data === null
        ? "null"
        : typeof data;
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const typeMatches = allowed.some((t) => {
      if (t === "integer") return typeof data === "number" && Number.isInteger(data);
      return actualType === t;
    });
    if (!typeMatches) {
      errors.push(`${path}: expected type ${allowed.join("|")}, got ${actualType}`);
      return { valid: false, errors };
    }
  }

  if (schema.enum && !schema.enum.includes(data)) {
    errors.push(`${path}: value ${JSON.stringify(data)} not in enum [${schema.enum.join(", ")}]`);
  }

  if (typeof data === "string") {
    if (typeof schema.minLength === "number" && data.length < schema.minLength) {
      errors.push(`${path}: length ${data.length} < minLength ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && data.length > schema.maxLength) {
      errors.push(`${path}: length ${data.length} > maxLength ${schema.maxLength}`);
    }
    if (schema.pattern) {
      const re = new RegExp(schema.pattern);
      if (!re.test(data)) {
        errors.push(`${path}: does not match pattern ${schema.pattern}`);
      }
    }
  }

  if (typeof data === "number") {
    if (typeof schema.minimum === "number" && data < schema.minimum) {
      errors.push(`${path}: ${data} < minimum ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && data > schema.maximum) {
      errors.push(`${path}: ${data} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(data) && schema.items) {
    for (let i = 0; i < data.length; i++) {
      const res = validateSchema(data[i], schema.items, `${path}[${i}]`);
      errors.push(...res.errors);
    }
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in data)) {
          errors.push(`${path}: missing required property "${key}"`);
        }
      }
    }
    if (schema.properties && typeof schema.properties === "object") {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (key in data) {
          const res = validateSchema(data[key], propSchema, `${path}.${key}`);
          errors.push(...res.errors);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
