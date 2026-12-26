// Loaded before an entry: the current pipeline's layout functions throw, so
// any request the entry does not give to Basalt fails. It loads no Basalt
// family. Flowchart, State and Swimlane have no other layout (decision 71);
// ER's is the one left.
import { spyOn } from 'bun:test'

const refuse = <M extends object>(module: M, name: keyof M & string) =>
  spyOn(module, name as never).mockImplementation((() => { throw new Error(`the old layout ran: ${name}`) }) as never)

refuse(await import('../../../er/layout.ts'), 'layoutErDiagram')
