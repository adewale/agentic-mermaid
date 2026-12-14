import { renderMermaidSVGAsync } from '../../../browser-lazy.ts'
import { knownBackendDescriptors } from '../../../scene/backend.ts'
await renderMermaidSVGAsync('pie\n "One" : 1', { style: ['crisp', 'paper'], security: 'strict' })
console.log(JSON.stringify(knownBackendDescriptors().map(value => value.inputName)))
