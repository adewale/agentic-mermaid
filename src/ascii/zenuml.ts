import { parseZenUML } from '../zenuml/parser.ts'
import { projectZenUMLSequence } from '../zenuml/sequence.ts'
import { renderSequenceDiagramTerminal } from './sequence.ts'
import { terminalLabelPunctuation } from '../shared/label-punctuation.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'

/** The same projection supplies semantic owners to the cell compositor. */
export function renderZenUMLTerminal(source: string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme, targetWidth?: number) {
  return renderSequenceDiagramTerminal(projectZenUMLSequence(parseZenUML(source), undefined, terminalLabelPunctuation(config.useAscii)), config, colorMode, theme, {}, targetWidth)
}
