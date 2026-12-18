import assert from 'node:assert/strict'
import test from 'node:test'
import { outputSchema } from '../planner/schema.js'
import { interpretSchema, searchSchema } from '../memory/assist.js'
import { extractSchema, groundSchema, summarizeSchema } from '../memory/extract.js'
import { suggestSchema } from '../memory/suggest.js'
import { travelSchema } from '../routes/web-estimate.js'

// Every schema sent to the model as a strict `json_schema`. The other tests use fake models, so a schema the provider refuses would pass
// them all and fail every real call: an `enum` beside a list of types ("Enum value 'transit' does not match declared type") broke every
// plan on 2026-12-18 that way. A nullable enum is written `anyOf: [{ type: 'string', enum: [...] }, { type: 'null' }]`.
const schemas: Record<string, unknown> = {
  outputSchema, interpretSchema, searchSchema, extractSchema, groundSchema, summarizeSchema, suggestSchema, travelSchema,
}

function problems(node: unknown, path: string, found: string[]): string[] {
  if (Array.isArray(node)) node.forEach((item, index) => problems(item, `${path}[${index}]`, found))
  else if (node && typeof node === 'object') {
    const entry = node as Record<string, unknown>
    if (Array.isArray(entry.enum) && Array.isArray(entry.type)) found.push(`${path}: enum beside a type list; use anyOf`)
    if (Array.isArray(entry.enum) && entry.enum.includes(null)) found.push(`${path}: null inside enum; use anyOf with { type: 'null' }`)
    if (entry.type === 'object' && entry.properties) {
      const keys = Object.keys(entry.properties as object)
      const required = new Set((entry.required as string[] | undefined) ?? [])
      if (entry.additionalProperties !== false) found.push(`${path}: strict objects need additionalProperties: false`)
      for (const key of keys) if (!required.has(key)) found.push(`${path}.${key}: strict objects list every property in required`)
    }
    for (const [key, value] of Object.entries(entry)) problems(value, `${path}.${key}`, found)
  }
  return found
}

test('every model schema is one a strict json_schema provider accepts', () => {
  for (const [name, schema] of Object.entries(schemas)) assert.deepEqual(problems(schema, name, []), [], name)
})
