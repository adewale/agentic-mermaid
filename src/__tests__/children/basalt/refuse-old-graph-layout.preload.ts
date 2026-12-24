// Loaded before an entry: the current pipeline's layout functions of the
// graph-kit families throw, so any request the entry does not give to Basalt
// fails. It loads no Basalt family.
import { spyOn } from 'bun:test'

const refuse = <M extends object>(module: M, name: keyof M & string) =>
  spyOn(module, name as never).mockImplementation((() => { throw new Error(`the old layout ran: ${name}`) }) as never)

refuse(await import('../../../layout-engine.ts'), 'layoutGraphSync')
refuse(await import('../../../swimlane/layout.ts'), 'layoutSwimlane')
refuse(await import('../../../class/layout.ts'), 'layoutClassDiagram')
refuse(await import('../../../er/layout.ts'), 'layoutErDiagram')
refuse(await import('../../../architecture/layout.ts'), 'layoutArchitectureDiagram')
refuse(await import('../../../c4/layout.ts'), 'layoutC4Diagram')
refuse(await import('../../../block/layout.ts'), 'layoutBlockDiagram')
refuse(await import('../../../usecase/layout.ts'), 'layoutUsecaseDiagram')
