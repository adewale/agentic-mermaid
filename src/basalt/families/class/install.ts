import { installBasaltFamily } from '../installed.ts'
import { basaltClassLayout, retainedClassPlacement } from './index.ts'
import { drawBasaltClass } from './paint.ts'

installBasaltFamily('class', {
  layout: basaltClassLayout,
  draw: (marks, ctx) => drawBasaltClass(marks, retainedClassPlacement(ctx.positioned), ctx),
})
