import type { StyleBackend, StyleBackendContext, BackendRegistrationOptions } from '../../../scene/backend.ts'
import type { SceneDoc, SceneNode } from '../../../scene/ir.ts'
const { DefaultBackend, knownBackendDescriptors, registerBackend, registerBuiltInBackend } = await import('../../../scene/backend.ts')
// Refusals are probed with arguments a refused writer must not read.
const noDoc = undefined as unknown as SceneDoc
const builtIn = (inputName: string, render: StyleBackend['render']): StyleBackend => ({
  ...DefaultBackend,
  id: inputName,
  capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: 'backend:' + inputName })),
  render,
})
const attempt = (call: () => unknown) => { try { call(); return 'returned' } catch (error) { return (error as Error).message } }
let calls = 0
const inputName = 'test-nondeterministic-built-in'
const id = 'backend:' + inputName
const backend = builtIn(inputName, (doc, context) => DefaultBackend.render(doc, context).replace('<svg ', '<svg data-conformance-call="' + ++calls + '" '))
registerBuiltInBackend(backend)
const callsAtRegistration = calls
const first = attempt(() => backend.render(noDoc, { seed: 0 }))
const callsAfterFirst = calls
const second = attempt(() => backend.render(noDoc, { seed: 0 }))
const passed = knownBackendDescriptors().find(entry => entry.identity.id === id)?.conformance.passed
// A first drawNode proves conformance just as a first render does.
let drawCalls = 0
const drawer = builtIn('test-nondeterministic-drawer', (doc, context) => DefaultBackend.render(doc, context).replace('<svg ', '<svg data-conformance-call="' + ++drawCalls + '" '))
registerBuiltInBackend(drawer)
const firstDraw = attempt(() => drawer.drawNode(undefined as unknown as SceneNode, undefined as unknown as StyleBackendContext))
// The lazy run holds the registry closed, as a registration's run does.
let mutation: string | undefined
const mutator = builtIn('test-mutating-built-in', (doc, context) => {
  mutation ??= attempt(() => registerBackend(undefined as unknown as StyleBackend, undefined as unknown as BackendRegistrationOptions))
  return DefaultBackend.render(doc, context)
})
registerBuiltInBackend(mutator)
attempt(() => mutator.render(noDoc, { seed: 0 }))
console.log(JSON.stringify({ callsAtRegistration, first, second, reran: calls !== callsAfterFirst, passed, firstDraw, mutation }))
