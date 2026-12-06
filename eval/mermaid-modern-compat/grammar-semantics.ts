import { projectAgenticRoadmap, projectReferenceRoadmap } from './grammar-projection-roadmap.ts'
import { projectAgenticEventModeling, projectReferenceEventModeling } from './grammar-projection-eventmodeling.ts'
import type { ParserObservation } from '../../src/shared/parser-observation.ts'
import { projectAgenticC4, projectReferenceC4 } from './grammar-projection-c4.ts'
import { projectAgenticGraphs, projectReferenceGraphs } from './grammar-projection-graphs.ts'
import { projectAgenticLines, projectReferenceLines } from './grammar-projection-lines.ts'
import { projectAgenticNumeric, projectReferenceNumeric } from './grammar-projection-numeric.ts'
import { projectAgenticSequence, projectReferenceSequence } from './grammar-projection-sequence.ts'
import { projectAgenticStable, projectReferenceStable } from './grammar-projection-stable.ts'
import type { GrammarReferenceReply, SemanticProjection } from './grammar-types.ts'
import { zenUMLMeaning } from '../../src/zenuml/body.ts'
import type { ZenUMLBody } from '../../src/zenuml/types.ts'

/** Per-family independent RESULT adapters. These projections do not emit or
 * substitute for Agentic token, statement, or builder-operation observations.
 */
export function projectAgenticSemantic(family: string, model: unknown, events: readonly ParserObservation[] = []): SemanticProjection | undefined {
  // Editing addresses are not authored grammar. This Agentic-only comparison
  // retains the actual recursive model; the public core exposes no AST oracle.
  if (family === 'zenuml') return { fields: ['participants', 'starter', 'statements', 'metadata'], value: JSON.parse(zenUMLMeaning(model as ZenUMLBody)) }
  return projectAgenticRoadmap(family, model) ?? projectAgenticEventModeling(family, model) ?? projectAgenticC4(family, model) ?? projectAgenticGraphs(family, model) ?? projectAgenticSequence(family, model) ?? projectAgenticNumeric(family, model) ?? projectAgenticLines(family, model) ?? projectAgenticStable(family, model, events)
}

export function projectReferenceSemantic(family: string, reply: GrammarReferenceReply): SemanticProjection | undefined {
  return projectReferenceRoadmap(family, reply) ?? projectReferenceEventModeling(family, reply) ?? projectReferenceC4(family, reply) ?? projectReferenceGraphs(family, reply) ?? projectReferenceSequence(family, reply) ?? projectReferenceNumeric(family, reply) ?? projectReferenceLines(family, reply) ?? projectReferenceStable(family, reply)
}
