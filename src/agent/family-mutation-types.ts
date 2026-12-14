import type { AgentflowMutationOp, AnyMutationOp, CynefinMutationOp, DiagramKind, ParsedDiagram, RailroadMutationOp, SwimlaneMutationOp, TreeviewMutationOp, UsecaseMutationOp, VennMutationOp, WardleyMutationOp } from './types.ts'

interface BuiltinFamilyMutationOps {
  agentflow: AgentflowMutationOp
  cynefin: CynefinMutationOp
  railroad: RailroadMutationOp
  swimlane: SwimlaneMutationOp
  treeview: TreeviewMutationOp
  usecase: UsecaseMutationOp
  venn: VennMutationOp
  wardley: WardleyMutationOp
}
/** The general dispatcher still accepts union-typed inputs. A concrete built-in
 * family cannot escape its operation type through that general overload. */
export type MutationOpForFamily<K extends DiagramKind> = K extends keyof BuiltinFamilyMutationOps ? BuiltinFamilyMutationOps[K] : AnyMutationOp
export type MutationOpForDiagram<D extends ParsedDiagram> = D extends { body: { kind: infer K } } ? (K extends DiagramKind ? MutationOpForFamily<K> : AnyMutationOp) : AnyMutationOp
