// @ts-check
// Plain Node, against a bundled serialization module. argv: its file URL.
/** @type {typeof import('../../../scene/serialization.ts')} */
const { canonicalizeSceneNodeSerialization: canonicalize } = await import(String(process.argv[2]))
process.stdout.write(canonicalize('<svg data-z="1" data-ä="2"></svg>'))
