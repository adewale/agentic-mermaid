// Shared by the graph-layout cache children: render stages a call runs.
import { withRenderStageObserver } from '../../../render-stages.ts'

export const observe = <T>(run: () => T): { value: T; stages: string[] } => {
  const stages: string[] = []
  const value = withRenderStageObserver(sample => stages.push(sample.stage), run)
  return { value, stages }
}
