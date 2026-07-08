import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMap } from '../../lib/MapContext'
import { loadOfflineMode, saveOfflineMode } from '../../lib/offlineMode'
import {
  clearTilesInPolygon,
  deleteTilesExclusiveTo,
  downloadOfflineTiles,
  getAllTileKeys,
  getOfflineTilesSize,
  getTilesSizeInPolygon,
  isPolygonSelfIntersecting,
  listTilesForPolygon,
  tileKey,
  tileKeysToCoords,
  type DownloadHandle,
  type DownloadProgress,
} from '../../lib/offlineTiles'
import {
  addSavedRegion,
  loadSavedRegions,
  removeSavedRegions,
  updateSavedRegion,
  type SavedOfflineRegion,
} from '../../lib/savedRegions'
import { sourcesIntersecting } from '../../lib/mapSources'
import type { LatLng } from '../../lib/types'

const DEFAULT_MIN_ZOOM = 11
export const DEFAULT_MAX_ZOOM_BY_SOURCE = {
  topo: 16,
  steepness: 15,
  'npolars-svalbard': 16,
  'npolars-janmayen': 15,
  satellite: 16,
} as const

export const OFFLINE_MIN_ZOOM = DEFAULT_MIN_ZOOM

/**
 * Per-region download progress. `downloaded` counts tiles already in IndexedDB
 * (either from this session or a previous one). `total` is the full tile count
 * committed at region creation time (region.tileKeys.length).
 */
export type RegionProgress = {
  downloaded: number
  total: number
}

export type OfflineContextValue = {
  polygon: LatLng[]
  addPolygonPoint: () => void
  updatePolygonPoint: (index: number, point: LatLng) => void
  removeLastPolygonPoint: () => void
  clearPolygon: () => void
  /** True if the polygon's edges cross themselves – the area is invalid. */
  selfIntersecting: boolean
  tileCount: number
  /** ID of the region currently being downloaded, or null. */
  activeDownloadId: string | null
  /** Per-region download progress keyed by region id. Present for all regions. */
  regionProgress: Record<string, RegionProgress>
  storageBytes: number
  savedRegions: SavedOfflineRegion[]
  /** Bytes used by each saved region, keyed by region id. Loads asynchronously. */
  regionSizes: Record<string, number>
  startDownload: () => void
  /** Cancel the download for the given region id and remove the region + its exclusive tiles. */
  cancelRegionDownload: (id: string) => Promise<void>
  removeSavedRegion: (id: string) => Promise<void>
  offlineMode: boolean
  setOfflineMode: (enabled: boolean) => void
  /** Selected source IDs for this download (basemaps + overlays). */
  selectedSourceIds: string[]
  /** Toggle a source on/off. */
  toggleSourceSelection: (sourceId: string) => void
  /** Custom max zoom level for each source. */
  customMaxZoom: Record<string, number>
  /** Update max zoom for a source. */
  setMaxZoomForSource: (sourceId: string, maxZoom: number) => void
  /** All applicable sources for the current polygon. */
  applicableSourceIds: string[]
}

const OfflineContext = createContext<OfflineContextValue | null>(null)

export function useOffline() {
  const value = useContext(OfflineContext)
  if (!value) throw new Error('useOffline must be used within OfflineProvider')
  return value
}

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { cursorCoordinate } = useMap()
  const [polygon, setPolygon] = useState<LatLng[]>([])
  const [storageBytes, setStorageBytes] = useState(0)
  const [savedRegions, setSavedRegions] = useState<SavedOfflineRegion[]>(() => loadSavedRegions())
  const [offlineMode, setOfflineModeState] = useState<boolean>(() => loadOfflineMode())
  const [regionSizes, setRegionSizes] = useState<Record<string, number>>({})
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([])
  const [customMaxZoom, setCustomMaxZoom] = useState<Record<string, number>>({})
  const [activeDownloadId, setActiveDownloadId] = useState<string | null>(null)
  const [regionProgress, setRegionProgress] = useState<Record<string, RegionProgress>>({})

  // Queue of region IDs waiting to be downloaded.
  const downloadQueueRef = useRef<string[]>([])
  // Active download handle for the current region.
  const activeHandleRef = useRef<DownloadHandle | null>(null)
  // Prevent concurrent download loops.
  const loopRunningRef = useRef(false)

  // ---------------------------------------------------------------------------
  // Setters
  // ---------------------------------------------------------------------------

  const setOfflineMode = useCallback((enabled: boolean) => {
    setOfflineModeState(enabled)
    saveOfflineMode(enabled)
  }, [])

  // ---------------------------------------------------------------------------
  // Storage size init
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false
    getOfflineTilesSize().then((b) => {
      if (!cancelled) setStorageBytes(b)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Automatically enable offline mode when the browser goes offline
  useEffect(() => {
    const handleOffline = () => setOfflineMode(true)
    window.addEventListener('offline', handleOffline)
    return () => window.removeEventListener('offline', handleOffline)
  }, [setOfflineMode])

  // Recompute per-region sizes whenever the saved-region list changes or a
  // download finishes (storageBytes acts as a proxy for "tile contents may
  // have changed").
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const next: Record<string, number> = {}
      for (const region of savedRegions) {
        if (cancelled) return
        const zoomMap =
          Object.keys(region.maxZoomBySource).length > 0 ? region.maxZoomBySource : DEFAULT_MAX_ZOOM_BY_SOURCE
        next[region.id] = await getTilesSizeInPolygon(region.polygon, region.minZoom, zoomMap, region.sourceIds)
      }
      if (!cancelled) setRegionSizes(next)
    })()
    return () => {
      cancelled = true
    }
  }, [savedRegions, storageBytes])

  // ---------------------------------------------------------------------------
  // Download loop
  // ---------------------------------------------------------------------------

  const runDownloadLoop = useCallback(async () => {
    if (loopRunningRef.current) return
    loopRunningRef.current = true

    while (downloadQueueRef.current.length > 0) {
      const regionId = downloadQueueRef.current[0]!
      const allRegions = loadSavedRegions()
      const region = allRegions.find((r) => r.id === regionId)

      if (!region) {
        downloadQueueRef.current.shift()
        continue
      }

      setActiveDownloadId(regionId)

      const coords = tileKeysToCoords(region.tileKeys)
      const existingKeys = await getAllTileKeys()

      const alreadyDownloaded = region.tileKeys.filter((k) => existingKeys.has(k)).length
      setRegionProgress((prev) => ({
        ...prev,
        [regionId]: { downloaded: alreadyDownloaded, total: region.tileKeys.length },
      }))

      const handle = downloadOfflineTiles(
        coords,
        (p: DownloadProgress) => {
          setRegionProgress((prev) => ({
            ...prev,
            [regionId]: { downloaded: p.completed, total: p.total },
          }))
        },
        existingKeys,
      )
      activeHandleRef.current = handle

      try {
        await handle.promise
      } catch {
        // Swallow — cancellation is handled below.
      }

      activeHandleRef.current = null
      downloadQueueRef.current.shift()

      // Re-read to check if the region was removed (e.g. cancelled).
      const updatedRegions = loadSavedRegions()
      const stillExists = updatedRegions.find((r) => r.id === regionId)
      if (stillExists && stillExists.status !== 'complete') {
        updateSavedRegion(regionId, { status: 'complete' })
        setSavedRegions(loadSavedRegions())
        setStorageBytes(await getOfflineTilesSize())
      }
    }

    setActiveDownloadId(null)
    loopRunningRef.current = false
  }, [])

  const enqueueRegions = useCallback(
    (ids: string[]) => {
      for (const id of ids) {
        if (!downloadQueueRef.current.includes(id)) {
          downloadQueueRef.current.push(id)
        }
      }
      runDownloadLoop()
    },
    [runDownloadLoop],
  )

  // ---------------------------------------------------------------------------
  // On-mount: seed progress + resume incomplete regions
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const regions = loadSavedRegions()
      const existingKeys = await getAllTileKeys()
      if (cancelled) return

      const initialProgress: Record<string, RegionProgress> = {}
      for (const r of regions) {
        const downloaded = r.tileKeys.filter((k) => existingKeys.has(k)).length
        initialProgress[r.id] = { downloaded, total: r.tileKeys.length }
      }
      setRegionProgress(initialProgress)

      if (navigator.onLine) {
        const incomplete = regions.filter((r) => r.status === 'downloading').map((r) => r.id)
        if (incomplete.length > 0) enqueueRegions(incomplete)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enqueueRegions])

  // Re-enqueue when browser comes back online.
  useEffect(() => {
    const handleOnline = () => {
      const regions = loadSavedRegions()
      const incomplete = regions.filter((r) => r.status === 'downloading').map((r) => r.id)
      const notAlreadyQueued = incomplete.filter(
        (id) => !downloadQueueRef.current.includes(id) && id !== activeDownloadId,
      )
      if (notAlreadyQueued.length > 0) enqueueRegions(notAlreadyQueued)
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [activeDownloadId, enqueueRegions])

  // ---------------------------------------------------------------------------
  // Polygon state
  // ---------------------------------------------------------------------------

  const selfIntersecting = useMemo(() => isPolygonSelfIntersecting(polygon), [polygon])

  const applicableSourceIds = useMemo(() => {
    if (polygon.length < 3) return []
    return sourcesIntersecting(polygon).map((s) => s.id)
  }, [polygon])

  useEffect(() => {
    if (polygon.length < 3) {
      setSelectedSourceIds([])
      setCustomMaxZoom({})
    } else if (applicableSourceIds.length > 0) {
      setSelectedSourceIds((prev) => {
        const stillApplicable = prev.filter((id) => applicableSourceIds.includes(id))
        if (stillApplicable.length === 0) return applicableSourceIds
        return stillApplicable
      })
    }
  }, [applicableSourceIds, polygon.length])

  const tiles = useMemo(() => {
    if (polygon.length < 3) return []
    if (selfIntersecting) return []

    const maxZoomMap: Record<string, number> = { ...DEFAULT_MAX_ZOOM_BY_SOURCE }
    for (const [sourceId, zoom] of Object.entries(customMaxZoom)) {
      maxZoomMap[sourceId] = zoom
    }

    return listTilesForPolygon(
      polygon,
      DEFAULT_MIN_ZOOM,
      maxZoomMap as typeof DEFAULT_MAX_ZOOM_BY_SOURCE,
      selectedSourceIds,
    )
  }, [polygon, selfIntersecting, selectedSourceIds, customMaxZoom])

  const addPolygonPoint = useCallback(() => {
    setPolygon((cur) => [...cur, { ...cursorCoordinate.current }])
  }, [cursorCoordinate])

  const updatePolygonPoint = useCallback((index: number, point: LatLng) => {
    setPolygon((cur) => {
      if (index < 0 || index >= cur.length) return cur
      const next = cur.slice()
      next[index] = point
      return next
    })
  }, [])

  const removeLastPolygonPoint = useCallback(() => {
    setPolygon((cur) => cur.slice(0, -1))
  }, [])

  const clearPolygon = useCallback(() => {
    setPolygon([])
  }, [])

  const toggleSourceSelection = useCallback((sourceId: string) => {
    setSelectedSourceIds((prev) => {
      if (prev.includes(sourceId)) return prev.filter((id) => id !== sourceId)
      return [...prev, sourceId]
    })
  }, [])

  const setMaxZoomForSource = useCallback((sourceId: string, maxZoom: number) => {
    setCustomMaxZoom((prev) => ({ ...prev, [sourceId]: maxZoom }))
  }, [])

  // ---------------------------------------------------------------------------
  // Public download actions
  // ---------------------------------------------------------------------------

  const startDownload = useCallback(() => {
    if (tiles.length === 0 || polygon.length < 3 || selfIntersecting) return

    const snapshot = polygon.slice()
    const sourceSnapshot = selectedSourceIds.slice()
    const tileKeySnapshot = tiles.map((t) => tileKey(t.sourceId, t.z, t.x, t.y))

    const maxZoomSnapshot: Record<string, number> = { ...DEFAULT_MAX_ZOOM_BY_SOURCE }
    for (const [sourceId, zoom] of Object.entries(customMaxZoom)) {
      maxZoomSnapshot[sourceId] = zoom
    }
    const activeMaxZoom: Record<string, number> = {}
    for (const sourceId of sourceSnapshot) {
      activeMaxZoom[sourceId] =
        maxZoomSnapshot[sourceId] ??
        DEFAULT_MAX_ZOOM_BY_SOURCE[sourceId as keyof typeof DEFAULT_MAX_ZOOM_BY_SOURCE] ??
        16
    }

    const region = addSavedRegion(snapshot, sourceSnapshot, tileKeySnapshot, DEFAULT_MIN_ZOOM, activeMaxZoom, 'downloading')

    setSavedRegions((prev) => [...prev, region])
    setRegionProgress((prev) => ({
      ...prev,
      [region.id]: { downloaded: 0, total: tileKeySnapshot.length },
    }))
    setPolygon([])

    enqueueRegions([region.id])
  }, [tiles, polygon, selfIntersecting, selectedSourceIds, customMaxZoom, enqueueRegions])

  const cancelRegionDownload = useCallback(
    async (id: string) => {
      if (activeDownloadId === id) {
        activeHandleRef.current?.cancel()
      }
      downloadQueueRef.current = downloadQueueRef.current.filter((qid) => qid !== id)

      const allRegions = loadSavedRegions()
      const target = allRegions.find((r) => r.id === id)
      if (!target) return
      const otherRegions = allRegions.filter((r) => r.id !== id)

      if (target.tileKeys.length > 0) {
        await deleteTilesExclusiveTo(
          target.tileKeys,
          otherRegions.map((r) => r.tileKeys),
        )
      } else {
        const zoomMap =
          Object.keys(target.maxZoomBySource).length > 0 ? target.maxZoomBySource : DEFAULT_MAX_ZOOM_BY_SOURCE
        await clearTilesInPolygon(target.polygon, target.minZoom, zoomMap, target.sourceIds)
      }

      const remaining = removeSavedRegions(new Set([id]))
      setSavedRegions(remaining)
      setRegionProgress((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setStorageBytes(await getOfflineTilesSize())
    },
    [activeDownloadId],
  )

  const removeSavedRegionById = useCallback(async (id: string) => {
    const allRegions = loadSavedRegions()
    const target = allRegions.find((r) => r.id === id)
    if (!target) return
    const otherRegions = allRegions.filter((r) => r.id !== id)

    if (target.tileKeys.length > 0) {
      await deleteTilesExclusiveTo(
        target.tileKeys,
        otherRegions.map((r) => r.tileKeys),
      )
    } else {
      const zoomMap =
        Object.keys(target.maxZoomBySource).length > 0 ? target.maxZoomBySource : DEFAULT_MAX_ZOOM_BY_SOURCE
      await clearTilesInPolygon(target.polygon, target.minZoom, zoomMap, target.sourceIds)
    }

    const remaining = removeSavedRegions(new Set([id]))
    setSavedRegions(remaining)
    setRegionProgress((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setStorageBytes(await getOfflineTilesSize())
  }, [])

  // ---------------------------------------------------------------------------
  // Context value
  // ---------------------------------------------------------------------------

  const value = useMemo<OfflineContextValue>(
    () => ({
      polygon,
      addPolygonPoint,
      updatePolygonPoint,
      removeLastPolygonPoint,
      clearPolygon,
      selfIntersecting,
      tileCount: tiles.length,
      activeDownloadId,
      regionProgress,
      storageBytes,
      savedRegions,
      regionSizes,
      startDownload,
      cancelRegionDownload,
      removeSavedRegion: removeSavedRegionById,
      offlineMode,
      setOfflineMode,
      selectedSourceIds,
      toggleSourceSelection,
      customMaxZoom,
      setMaxZoomForSource,
      applicableSourceIds,
    }),
    [
      polygon,
      addPolygonPoint,
      updatePolygonPoint,
      removeLastPolygonPoint,
      clearPolygon,
      selfIntersecting,
      tiles.length,
      activeDownloadId,
      regionProgress,
      storageBytes,
      savedRegions,
      regionSizes,
      startDownload,
      cancelRegionDownload,
      removeSavedRegionById,
      offlineMode,
      setOfflineMode,
      selectedSourceIds,
      toggleSourceSelection,
      customMaxZoom,
      setMaxZoomForSource,
      applicableSourceIds,
    ],
  )

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}
