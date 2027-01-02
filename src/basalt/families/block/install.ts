import { installBasaltFamily } from '../installed.ts'
import { layoutBasaltBlock, positionedBlockView } from './positioned.ts'

installBasaltFamily('block', { layout: ctx => positionedBlockView(layoutBasaltBlock(ctx)) })
