import { sceneLowering } from '../scene/drawing.ts'
import { drawUsecase } from '../basalt/families/usecase/paint.ts'
import type { PositionedUsecase } from './types.ts'

export const lowerUsecaseScene = sceneLowering<PositionedUsecase>(drawUsecase)
