/**
 * Tests over the bundle patch, run with `node --test`.
 *
 * The patch is data, so what can rot is its agreement with the code beside it:
 * the sentinel host the fence rewrites, the single route the endpoint switch
 * assumes, and the group name the model picker shows.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load } from 'js-yaml'

import { Config } from '../lib/index.js'

const patch = load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'))
const providers = patch.find((row) => row.id === 'llm-pi-ai').config.providers
const route = providers.agentrouter

/**
 * The DeepSeek thinking-protocol requirements the removed `deepseek-v4-flash`
 * needed under the chat-completions route. Its successor `deepseek-v4.1-flash`
 * answers on /v1/responses and rides this route's protocol without any of that
 * compat — the assertions below are therefore guarded against *reappearing*:
 * if a future catalog entry carries them again, these tests start applying to
 * it, because the reasons they record are properties of the relay's DeepSeek
 * backends, not of one model id.
 */
const deepseek = route.models.find((model) => model.compat?.thinkingFormat === 'deepseek')
const deepseekSkip =
  deepseek === undefined
    ? 'no model on this route declares the DeepSeek thinking protocol right now'
    : false

test('exactly one relay route is declared', () => {
  assert.deepEqual(Object.keys(providers), ['agentrouter'], 'a second route would double every model in the picker')
})

test('the route baseURL addresses the host the fence rewrites', () => {
  const { sentinel, endpoints } = Config({})
  assert.equal(new URL(route.baseURL).host, sentinel, 'an unrewritten sentinel is the point of the design')
  for (const host of Object.values(endpoints)) {
    assert.notEqual(host, sentinel, 'the sentinel must never be a real endpoint')
  }
})

test('the picker group title is a name, not a notice', () => {
  // The group title is the only string this plugin can put in that menu, which
  // makes it tempting to explain the endpoint there. It is a label: one group,
  // one name. Guidance belongs to the settings card, which owns the switch.
  assert.equal(route.displayName, 'AgentRouter')
})

test('the plugin row is inserted so the fence and the switch actually load', () => {
  const insert = patch.at(-1).insert
  assert.deepEqual(insert, [{ id: 'llm-agentrouter', name: 'dsh-llm-agentrouter' }])
})

test('every model declares the levels the catalog documents', () => {
  const ids = route.models.map((model) => model.id)
  assert.deepEqual(ids, ['gpt-6.2-sol', 'deepseek-v4.1-flash'])

  const wire = ['none', 'low', 'medium', 'high', 'xhigh', 'max']
  for (const model of route.models) {
    const levels = Object.entries(model.reasoningEfforts)
    assert.ok(
      levels.some(([level]) => level !== 'off'),
      `${model.id} must offer a thinking level`,
    )
    for (const [level, spelling] of levels) {
      if (level === 'off') continue
      assert.ok(
        wire.includes(spelling),
        `${model.id}.${level} sends "${spelling}", which the catalog does not list`,
      )
    }
  }
})

test('every model in the catalog offers a working Off', () => {
  // Offering Off is not enough — it has to *do* something. On Responses a level
  // mapped to null sends no `reasoning` object at all and the relay lets the
  // model think anyway (measured on the family's gpt-5.6-sol: 25 reasoning
  // tokens with the field omitted, 0 with an explicit `none`). So Off must
  // carry a wire value.
  for (const model of route.models) {
    assert.equal(
      model.reasoningEfforts?.off,
      'none',
      `${model.id} must spell Off as "none", not leave it empty`,
    )
  }
})

test('the route speaks the protocol the relay serves its catalog on', () => {
  // The relay answers 400 for every id in this catalog on
  // /v1/chat/completions («请改用 /v1/responses»), so completions here would
  // break every model rather than one.
  assert.equal(route.api, 'openai-responses')
})

test('no compat switch is declared that the route protocol refuses', () => {
  // The failure this guards against is a hard resolution error, not a silent
  // one: `model "<id>" sets compat "<field>", but its api is "openai-responses",
  // which does not take it`. dsh-llm-pi-ai gates every switch by protocol, and
  // the two compat types share almost no field names.
  const offered = new Set([
    'supportsDeveloperRole',
    'supportsMaxOutputTokens',
    'supportsStrictMode',
    'supportsLongCacheRetention',
  ])
  for (const [site, compat] of [
    ['route', route.compat],
    ...route.models.map((model) => [`model ${model.id}`, model.compat]),
  ]) {
    for (const field of Object.keys(compat ?? {})) {
      assert.ok(
        offered.has(field),
        `${site} sets compat "${field}", which openai-responses does not offer; it offers ${[...offered].join(', ')}`,
      )
    }
  }
})

test('a DeepSeek-protocol model can actually stop thinking', { skip: deepseekSkip }, () => {
  // Omitting `reasoning_effort` still returns reasoning content for these
  // backends, so an empty `off:` would render a switch that changes nothing.
  // Only the relay's own `none` disables it.
  assert.equal(deepseek.reasoningEfforts.off, 'none')
})

test('a DeepSeek-protocol model declares the DeepSeek thinking protocol explicitly', { skip: deepseekSkip }, () => {
  // The relay serves these models from a DeepSeek-compatible thinking API
  // under its own hostname, so pi-ai cannot infer the protocol from the URL
  // the way it does for api.deepseek.com — the protocol has to be declared.
  // Without the replay flag, assistant tool-call history goes out without
  // `reasoning_content` and that upstream rejects the request — only once a
  // tool call has happened, which is why it hides from fresh sessions.
  const compat = deepseek.compat
  assert.equal(compat?.thinkingFormat, 'deepseek')
  assert.equal(compat?.requiresReasoningContentOnAssistantMessages, true)
  assert.equal(compat?.supportsDeveloperRole, false)
  assert.equal(compat?.supportsStore, false)
})
