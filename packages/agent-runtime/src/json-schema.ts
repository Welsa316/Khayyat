import { z } from "zod";

/**
 * JSON Schema for `claude -p --json-schema`. The CLI's validator rejects the
 * draft 2020-12 `$schema` URI that Zod emits by default ("no schema with key
 * or ref …draft/2020-12/schema"), so emit draft-07 constructs and drop the
 * `$schema` tag entirely.
 */
export function toCliJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  return rest;
}
