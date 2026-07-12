import { defineTool } from '../defineTool'
import { PiRuler } from 'react-icons/pi'
import { MeasureProvider } from './context'
import { MeasureMapChildren } from './MapChildren'
import { MeasureOverlay } from './Overlay'

export const measureTool = defineTool({
  id: 'measure',
  title: 'Measure distance',
  icon: PiRuler,
  Provider: MeasureProvider,
  MapChildren: MeasureMapChildren,
  Overlay: MeasureOverlay,
  defaultUi: ['coordsBox'],
  // The elevation-profile panel occupies the bottom-left (bottom: 36px, ~90px tall);
  // push the CoordsBox above it.
  coordsBoxBottomOffset: 140,
})
