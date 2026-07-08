import { useState } from 'react'
import { useActiveTool } from '../../lib/ActiveToolContext'
import { useOffline } from './context'
import { ListView } from './OfflineListView'
import { CreateView } from './OfflineCreateView'

type Mode = 'list' | 'create'

export function OfflineOverlay() {
  const { deactivateTool } = useActiveTool()
  const offline = useOffline()
  const {
    polygon,
    addPolygonPoint,
    removeLastPolygonPoint,
    clearPolygon,
    selfIntersecting,
    tileCount,
    regionProgress,
    storageBytes,
    startDownload,
    cancelRegionDownload,
    offlineMode,
    setOfflineMode,
    savedRegions,
    removeSavedRegion,
    regionSizes,
  } = offline

  const [mode, setMode] = useState<Mode>('list')
  const [areaLocked, setAreaLocked] = useState(false)

  function enterCreate() {
    clearPolygon()
    setAreaLocked(false)
    setMode('create')
  }

  function exitCreate() {
    clearPolygon()
    setAreaLocked(false)
    setMode('list')
  }

  function handleClose() {
    if (mode === 'create') {
      clearPolygon()
    }
    deactivateTool()
  }

  function handleDownload() {
    startDownload()
    // Polygon is cleared by startDownload; go straight to list where progress is shown.
    setMode('list')
  }

  if (mode === 'create') {
    return (
      <CreateView
        polygon={polygon}
        tileCount={tileCount}
        selfIntersecting={selfIntersecting}
        locked={areaLocked}
        onAdd={addPolygonPoint}
        onUndo={removeLastPolygonPoint}
        onClear={() => {
          clearPolygon()
          setAreaLocked(false)
        }}
        onBack={exitCreate}
        onSetArea={() => setAreaLocked(true)}
        onEditArea={() => setAreaLocked(false)}
        onDownload={handleDownload}
      />
    )
  }

  return (
    <ListView
      onClose={handleClose}
      onNewRegion={enterCreate}
      offlineMode={offlineMode}
      setOfflineMode={setOfflineMode}
      storageBytes={storageBytes}
      savedRegions={savedRegions}
      regionSizes={regionSizes}
      onRemoveRegion={removeSavedRegion}
      onCancelRegionDownload={cancelRegionDownload}
      regionProgress={regionProgress}
    />
  )
}

/**
 * Sidebar badge – shown on the tool button while a download is in progress.
 * Exported so offline/index.ts can attach it to the tool definition.
 */
export function OfflineDownloadBadge() {
  const { activeDownloadId, regionProgress } = useOffline()
  if (!activeDownloadId) return null
  const p = regionProgress[activeDownloadId]
  if (!p) return null
  const pct = p.total ? Math.round((p.downloaded / p.total) * 100) : 0
  return (
    <span className="bg-orange-500 text-white text-xs font-bold rounded-md px-1.5 py-0.5 ml-1 flex-shrink-0">
      {pct}%
    </span>
  )
}

