import { installBasaltFamily } from '../installed.ts'
import { layoutBasaltEr } from './index.ts'
import { drawBasaltEr } from './paint.ts'

installBasaltFamily('er', {
  layout: ctx => layoutBasaltEr(ctx).positioned,
  draw: (marks, ctx) => drawBasaltEr(marks, ctx.positioned, ctx),
})
