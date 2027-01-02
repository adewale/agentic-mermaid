import { semanticChildId, semanticNamespacedId } from '../scene/identity.ts'
import { generatedIds } from '../shared/generated-identity.ts'

/** Each branch's public id, by name, as the drawing and the layout JSON both
 * name it. Authored commit ids win: a commit named `branch:main` keeps its
 * name, and the branch beside it takes a distinct generated id. */
export function gitBranchIds(diagram: Readonly<{ commits: readonly { id: string }[]; branches: readonly { name: string }[] }>): Map<string, string> {
  const allocate = generatedIds(diagram.commits.map(commit => commit.id))
  return new Map(diagram.branches.map(branch => [branch.name, allocate(semanticNamespacedId('branch', branch.name), ['branch', branch.name])]))
}

/** The id of a commit's dot, its outline, as the drawing and the content
 * list (drawn-content-lists.ts) name it. */
export const gitCommitShapeId = (commitId: string) => semanticChildId(commitId, 'shape')
