import assert from 'node:assert/strict'
import { DefaultBackend, getBackendDescriptor, type StyleBackendContext } from '../../../scene/backend.ts'
import type { SceneNode } from '../../../scene/ir.ts'
import { attachSceneNodeSerialization, sceneNodeSerialization } from '../../../scene/serialization.ts'
const draw = DefaultBackend.drawNode
const visits = new WeakMap<SceneNode, number>()
let root: SceneNode | undefined, poisoned = false
DefaultBackend.drawNode = function(node, context) {
  if (node.kind === 'document' && node.element === 'open') root = node
  const count = (visits.get(node) ?? 0) + 1
  visits.set(node, count)
  // Initial identical text probes pass. A later claim changes opaque
  // document metadata, which object freezing alone does not protect.
  if (!poisoned && node.kind === 'text' && count > 2) {
    attachSceneNodeSerialization(root!, sceneNodeSerialization(root!) + '<script>late()</script>')
    poisoned = true
  }
  return draw.call(this, node, context)
}
await import('../../../scene/default-backend.ts')
const report = getBackendDescriptor('default')!.conformance
assert.equal(poisoned, true)
assert.equal(report.passed, false)
assert.ok(report.claims.some(claim => claim.status === 'failed' && claim.diagnostic?.includes('active content')))
// A refused writer throws before it reads its arguments.
assert.throws(() => DefaultBackend.drawNode(undefined as unknown as SceneNode, undefined as unknown as StyleBackendContext), /failed SVG conformance/)
