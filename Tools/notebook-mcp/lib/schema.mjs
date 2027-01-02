// A small checker for the JSON Schema subset the tool inputs use: object with
// properties, required and additionalProperties: false; string (pattern, enum, maxLength);
// integer (minimum); object. It returns the first problem as text, or null.

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function checkValue(schema, value, name) {
  const actual = typeOf(value);
  if (schema.type === "integer" && actual !== "integer") return `${name} must be a whole number.`;
  if (schema.type === "string" && actual !== "string") return `${name} must be text.`;
  if (schema.type === "object" && actual !== "object") return `${name} must be an object.`;
  if (schema.enum && !schema.enum.includes(value)) return `${name} must be one of: ${schema.enum.map((v) => v === "" ? '""' : v).join(", ")}.`;
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
    return `${name} must be ${schema.patternHint ?? "1 to 80 lowercase letters, digits or hyphens, such as work-computer"}.`;
  }
  if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${name} is longer than ${schema.maxLength} characters.`;
  if (schema.minimum !== undefined && value < schema.minimum) return `${name} must be ${schema.minimum} or more.`;
  return null;
}

export function validateArguments(schema, args) {
  if (typeOf(args) !== "object") return "Arguments must be an object.";
  for (const name of schema.required ?? []) {
    if (args[name] === undefined) return `${name} is required.`;
  }
  for (const [name, value] of Object.entries(args)) {
    // Own properties only, so names such as "constructor" or "__proto__" are refused too.
    const property = Object.hasOwn(schema.properties ?? {}, name) ? schema.properties[name] : undefined;
    if (!property) {
      return name === "date"
        ? "date can't be sent: the server sets it on every change."
        : `Unknown argument ${name}. Allowed: ${Object.keys(schema.properties ?? {}).join(", ") || "none"}.`;
    }
    const problem = checkValue(property, value, name);
    if (problem) return problem;
  }
  return null;
}
