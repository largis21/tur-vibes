import { useState } from 'react'
import { PiPlus, PiTrash, PiX } from 'react-icons/pi'
import { ModalShell } from '../../components/ui/ModalShell'
import { RegionPreview } from '../../components/RegionPreview'
import type { SavedOfflineRegion } from '../../lib/savedRegions'
import type { RegionProgress } from './context'
import { ToggleSwitch, formatBytes, primaryButton } from './OfflineShared'
import { useNetworkConnection } from '../../lib/useNetworkConnection'

export function ListView({
  onClose,
  onNewRegion,
  offlineMode,
  setOfflineMode,
  storageBytes,
  savedRegions,
  regionSizes,
  onRemoveRegion,
  onCancelRegionDownload,
  regionProgress,
}: {
  onClose: () => void
  onNewRegion: () => void
  offlineMode: boolean
  setOfflineMode: (v: boolean) => void
  storageBytes: number
  savedRegions: SavedOfflineRegion[]
  regionSizes: Record<string, number>
  onRemoveRegion: (id: string) => Promise<void>
  onCancelRegionDownload: (id: string) => Promise<void>
  regionProgress: Record<string, RegionProgress>
}) {
  const isOnline = useNetworkConnection()

  return (
    <ModalShell
      title="Offline maps"
      subtitle={`Stored: ${formatBytes(storageBytes)}`}
      onClose={onClose}
      scrollable
      zIndex={20}
    >
      {isOnline && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1">
            <div className="text-white text-sm font-bold">Offline mode</div>
            <div className="text-gray-400 text-xs mt-0.5">Use only downloaded maps. No network requests.</div>
          </div>
          <ToggleSwitch checked={offlineMode} onChange={setOfflineMode} />
        </div>
      )}

      <div className="text-gray-300 text-xs font-bold uppercase tracking-wider mt-1">Saved areas</div>

      <SavedRegionsList
        regions={savedRegions}
        regionSizes={regionSizes}
        onRemove={onRemoveRegion}
        onCancel={onCancelRegionDownload}
        regionProgress={regionProgress}
      />

      <button onClick={onNewRegion} className={primaryButton}>
        <PiPlus size={18} className="flex-shrink-0" />
        <span>New area</span>
      </button>
    </ModalShell>
  )
}

function SavedRegionsList({
  regions,
  regionSizes,
  onRemove,
  onCancel,
  regionProgress,
}: {
  regions: SavedOfflineRegion[]
  regionSizes: Record<string, number>
  onRemove: (id: string) => Promise<void>
  onCancel: (id: string) => Promise<void>
  regionProgress: Record<string, RegionProgress>
}) {
  const [busyId, setBusyId] = useState<string | null>(null)

  async function handleRemove(id: string) {
    setBusyId(id)
    try {
      await onRemove(id)
    } finally {
      setBusyId(null)
    }
  }

  async function handleCancel(id: string) {
    setBusyId(id)
    try {
      await onCancel(id)
    } finally {
      setBusyId(null)
    }
  }

  if (regions.length === 0) {
    return <div className="text-gray-400 text-sm py-3 px-1">No saved areas yet. Tap "New area" to download one.</div>
  }

  return (
    <div className="flex flex-row gap-3 overflow-x-auto overflow-y-hidden pb-1 overscroll-contain">
      {regions.map((region) => {
        const isBusy = busyId === region.id
        const isDownloading = region.status === 'downloading'
        const progress = regionProgress[region.id]
        const pct =
          isDownloading && progress && progress.total > 0
            ? Math.round((progress.downloaded / progress.total) * 100)
            : isDownloading
              ? 0
              : 100

        return (
          <div key={region.id} className="flex flex-col gap-2 p-2.5 bg-white/6 rounded-lg flex-shrink-0 w-40">
            <RegionPreview polygon={region.polygon} width={140} height={140} />
            <div className="min-w-0">
              <div className="text-white text-sm font-bold truncate">
                {new Date(region.createdAt).toLocaleDateString()}
              </div>
              <div className="text-gray-400 text-xs mt-0.5 truncate">
                {isDownloading
                  ? `${pct}%`
                  : regionSizes[region.id] != null
                    ? formatBytes(regionSizes[region.id]!)
                    : '…'}
              </div>
            </div>

            {/* Progress bar shown while downloading */}
            {isDownloading && (
              <div className="bg-white/12 rounded h-1 overflow-hidden">
                <div
                  className="bg-accent h-full transition-all duration-100"
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}

            {isDownloading ? (
              <button
                disabled={isBusy}
                onClick={() => handleCancel(region.id)}
                aria-label="Cancel download"
                className={`flex items-center justify-center gap-1.5 h-9 rounded-lg bg-gray-600 hover:bg-gray-700 text-white text-sm font-bold transition-all ${
                  isBusy ? 'opacity-40 cursor-not-allowed' : ''
                }`}
              >
                <PiX size={16} className="flex-shrink-0" />
                <span>Cancel</span>
              </button>
            ) : (
              <button
                disabled={isBusy}
                onClick={() => handleRemove(region.id)}
                aria-label="Remove download"
                className={`flex items-center justify-center gap-1.5 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-all ${
                  isBusy ? 'opacity-40 cursor-not-allowed' : ''
                }`}
              >
                <PiTrash size={16} className="flex-shrink-0" />
                <span>Remove</span>
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

