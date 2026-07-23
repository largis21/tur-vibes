import { defineTool } from '../defineTool'
import { PiMapTrifold } from 'react-icons/pi'
import { TegnforklaringOverlay } from './Overlay'

export const tegnforklaringTool = defineTool({
  id: 'tegnforklaring',
  title: 'Tegnforklaring',
  icon: PiMapTrifold,
  Overlay: TegnforklaringOverlay,
  cursor: false,
})
