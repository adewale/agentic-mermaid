import type { C4Body } from '../../../c4/types.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutC4OnBasalt } from './layout.ts'
import { drawC4OnBasalt } from './paint.ts'

installBasaltFamily('c4', {
  layout: ({ familyConfig, renderOptions, styleFace }) => {
    const { model, c4, themeVariables } = familyConfig as { model: C4Body; c4: Record<string, unknown>; themeVariables: Record<string, unknown> }
    return layoutC4OnBasalt(model, renderOptions, styleFace, c4, themeVariables)
  },
  draw: drawC4OnBasalt,
})
