import { ipcMain } from 'electron'
import {
  analyzeLocalVideos,
  archiveLocalVideosByRule,
  batchAddLocalVideoTags,
  batchRateLocalVideos,
  batchRenameLocalVideos,
  findDuplicateLocalVideos,
  getAnalyzingLocalVideoIds,
  getLocalVideoDetail,
  getLocalVideoRoots,
  importLocalVideoPaths,
  initLocalVideosService,
  listLocalVideos,
  moveLocalVideosToFolder,
  openLocalVideoExternal,
  openLocalVideoInFolder,
  pickAndImportLocalFiles,
  pickAndImportLocalFolder,
  rateLocalVideo,
  recordPlayLocalVideo,
  removeLocalVideoRoot,
  removeLocalVideos,
  renameLocalFolder,
  renameLocalVideo,
  saveLocalVideoProgress,
  setLocalVideoCoverAtTime,
  stopLocalVideoAnalysis,
  syncLocalVideoFolders,
  updateLocalVideoManualTags,
  updateLocalVideoRemark
} from '../services/local-videos'
import {
  convertLocalVideosToMp4,
  getConvertingLocalVideoIds,
  getLocalVideoCodecInfo,
  scanIncompatibleLocalVideos,
  stopIncompatibleLocalVideosScan,
  stopLocalVideoConversion
} from '../services/local-videos/convert'
import type {
  LocalVideoArchiveOptions,
  LocalVideoBatchRenameItem,
  LocalVideoPlaybackCaps
} from '../../shared/local-videos'

export function registerLocalVideosIpc(): void {
  initLocalVideosService()

  ipcMain.handle('localVideos:list', () => listLocalVideos())
  ipcMain.handle('localVideos:getDetail', (_event, id: number) => getLocalVideoDetail(id))
  ipcMain.handle('localVideos:pickFiles', () => pickAndImportLocalFiles())
  ipcMain.handle('localVideos:pickFolder', () => pickAndImportLocalFolder())
  ipcMain.handle('localVideos:importPaths', (_event, paths: string[]) =>
    importLocalVideoPaths(Array.isArray(paths) ? paths : [])
  )
  ipcMain.handle('localVideos:syncFolders', (_event, singleRoot?: string) =>
    syncLocalVideoFolders(singleRoot)
  )
  ipcMain.handle('localVideos:findDuplicates', () => findDuplicateLocalVideos())
  ipcMain.handle('localVideos:getRoots', () => getLocalVideoRoots())
  ipcMain.handle('localVideos:removeRoot', (_event, rootPath: string) =>
    removeLocalVideoRoot(rootPath)
  )
  ipcMain.handle('localVideos:moveToFolder', (_event, ids: number[], targetDir?: string) =>
    moveLocalVideosToFolder(Array.isArray(ids) ? ids : [], targetDir)
  )
  ipcMain.handle('localVideos:renameVideo', (_event, id: number, newTitle: string) =>
    renameLocalVideo(id, newTitle)
  )
  ipcMain.handle('localVideos:renameFolder', (_event, folderPath: string, newName: string) =>
    renameLocalFolder(folderPath, newName)
  )
  ipcMain.handle('localVideos:remove', (_event, ids: number[], deleteDiskFiles?: boolean) =>
    removeLocalVideos(Array.isArray(ids) ? ids : [], Boolean(deleteDiskFiles))
  )
  ipcMain.handle('localVideos:setRating', (_event, id: number, rating: string) =>
    rateLocalVideo(id, rating)
  )
  ipcMain.handle('localVideos:batchSetRating', (_event, ids: number[], rating: string) =>
    batchRateLocalVideos(Array.isArray(ids) ? ids : [], rating)
  )
  ipcMain.handle('localVideos:setManualTags', (_event, id: number, tags: string[]) =>
    updateLocalVideoManualTags(id, Array.isArray(tags) ? tags : [])
  )
  ipcMain.handle('localVideos:batchAddTags', (_event, ids: number[], tags: string[]) =>
    batchAddLocalVideoTags(Array.isArray(ids) ? ids : [], Array.isArray(tags) ? tags : [])
  )
  ipcMain.handle('localVideos:setRemark', (_event, id: number, remark: string) =>
    updateLocalVideoRemark(id, typeof remark === 'string' ? remark : '')
  )
  ipcMain.handle('localVideos:saveProgress', (_event, id: number, seconds: number) =>
    saveLocalVideoProgress(id, seconds)
  )
  ipcMain.handle('localVideos:recordPlay', (_event, id: number) => recordPlayLocalVideo(id))
  ipcMain.handle('localVideos:batchRename', (_event, items: LocalVideoBatchRenameItem[]) =>
    batchRenameLocalVideos(Array.isArray(items) ? items : [])
  )
  ipcMain.handle('localVideos:archiveByRule', (_event, options: LocalVideoArchiveOptions) =>
    archiveLocalVideosByRule(options)
  )
  ipcMain.handle('localVideos:setCoverAtTime', (_event, id: number, seconds: number) =>
    setLocalVideoCoverAtTime(id, seconds)
  )
  ipcMain.handle('localVideos:openFolder', (_event, id: number) => openLocalVideoInFolder(id))
  ipcMain.handle('localVideos:openExternal', (_event, id: number) => openLocalVideoExternal(id))
  ipcMain.handle('localVideos:analyze', (_event, ids: number[], providerId?: string | null) =>
    analyzeLocalVideos(Array.isArray(ids) ? ids : [], providerId)
  )
  ipcMain.handle('localVideos:stopAnalysis', () => stopLocalVideoAnalysis())
  ipcMain.handle('localVideos:getAnalyzingIds', () => getAnalyzingLocalVideoIds())
  ipcMain.handle('localVideos:getCodecInfo', (_event, id: number) => getLocalVideoCodecInfo(id))
  ipcMain.handle(
    'localVideos:convertToMp4',
    (_event, ids: number[], replaceOriginal = true) =>
      convertLocalVideosToMp4(Array.isArray(ids) ? ids : [], Boolean(replaceOriginal))
  )
  ipcMain.handle('localVideos:stopConvert', () => stopLocalVideoConversion())
  ipcMain.handle('localVideos:getConvertingIds', () => getConvertingLocalVideoIds())
  ipcMain.handle(
    'localVideos:scanIncompatible',
    (_event, forceRescan?: boolean, caps?: LocalVideoPlaybackCaps) =>
      scanIncompatibleLocalVideos(Boolean(forceRescan), caps)
  )
  ipcMain.handle('localVideos:stopScanIncompatible', () => stopIncompatibleLocalVideosScan())
}
