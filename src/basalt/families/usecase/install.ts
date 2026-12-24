import { installBasaltFamily } from '../installed.ts'
import { layoutUsecaseOnBasalt } from './layout.ts'
import { drawUsecase } from './paint.ts'

installBasaltFamily('usecase', { layout: layoutUsecaseOnBasalt, draw: drawUsecase })
