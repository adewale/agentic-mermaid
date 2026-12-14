import assert from 'node:assert/strict'
import { DefaultBackend, getBackendDescriptor, registerBuiltInBackend, type StyleBackend } from '../../../scene/backend.ts'
// argv: 'accessor' or 'proxy', the observed backend surface.
const mode = process.argv[2]
const events: string[] = []
if (mode === 'accessor') {
  const draw = DefaultBackend.drawNode
  let method: StyleBackend['drawNode'] = function(this: StyleBackend, node, context) { events.push('call'); assert.equal(this, DefaultBackend); return draw.call(this, node, context) }
  Object.defineProperty(DefaultBackend, 'drawNode', {
    enumerable: true, configurable: true,
    get() { events.push('get'); return method },
    set(value: StyleBackend['drawNode']) { events.push('set'); method = value },
  })
  await import('../../../scene/default-backend.ts')
  assert.deepEqual(events, ['get', 'set'])
  assert.equal(getBackendDescriptor('default')!.conformance.passed, true)
  const calls = events.slice(2)
  assert.ok(calls.length > 2)
  for (let index = 0; index < calls.length; index += 2) assert.deepEqual(calls.slice(index, index + 2), ['get', 'call'])
} else {
  const target = { ...DefaultBackend, id: 'test-proxy', capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: 'backend:test-proxy' })) }
  const proxy = new Proxy(target, {
    get(object, key, receiver) { events.push('get:' + String(key)); return Reflect.get(object, key, receiver) },
    getOwnPropertyDescriptor(object, key) { events.push('descriptor:' + String(key)); return Reflect.getOwnPropertyDescriptor(object, key) },
  })
  registerBuiltInBackend(proxy)
  // Eligibility checks must not inspect a custom/proxy property surface.
  assert.deepEqual(events.slice(0, 2), ['get:id', 'get:capabilities'])
  assert.equal(getBackendDescriptor('test-proxy')!.backend, proxy)
  assert.equal(getBackendDescriptor('test-proxy')!.conformance.passed, true)
}
