import { PiX } from 'react-icons/pi'
import { useActiveTool } from '../../lib/ActiveToolContext'

export function TegnforklaringOverlay() {
  const { deactivateTool } = useActiveTool()

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tegnforklaring"
      style={{
        position: 'fixed',
        inset: 0,
        background: '#fff',
        zIndex: 100,
        overflowY: 'auto',
      }}
    >
      <button
        aria-label="Close"
        onClick={deactivateTool}
        style={{
          position: 'fixed',
          top: 12,
          right: 12,
          width: 40,
          height: 40,
          borderRadius: 8,
          background: 'rgba(17, 24, 39, 0.85)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: 'none',
          cursor: 'pointer',
          zIndex: 101,
        }}
      >
        <PiX size={20} color="#fff" style={{ display: 'block' }} />
      </button>

      <img
        src="/tegnforklaring/1.png"
        alt="Tegnforklaring 1"
        style={{ display: 'block', width: '100%' }}
      />
      <img
        src="/tegnforklaring/2.png"
        alt="Tegnforklaring 2"
        style={{ display: 'block', width: '100%' }}
      />
    </div>
  )
}
