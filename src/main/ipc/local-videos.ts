import { ipcMain } from 'electron'
import {
  analyzeLocalVideos,
  batchRateLocalVideos,
  getAnalyzingLocalVideoIds,
  importLocalVideoPaths,
  initLocalVideosService,
  listLocalVideos,
  moveLocalVideosToFolder,
  openLocalVideoExternal,
  openLocalVideoInFolder,
  pickAndImportLocalFiles,
  pickAndImportLocalFolder,
  rateLocalVideo,
  removeLocalVideos,
  renameLocalFolder,
  renameLocalVideo,
  stopLocalVideoAnalysis,
  syncLocalVideoFolders
} from '../services/local-videos'

export function registerLocalVideosIpc(): void {
  initLocalVideosService()

  ipcMain.handle('localVideos:list', () => listLocalVideos())
  ipcMain.handle('localVideos:pickFiles', () => pickAndImportLocalFiles())
  ipcMain.handle('localVideos:pickFolder', () => pickAndImportLocalFolder())
  ipcMain.handle('localVideos:importPaths', (_event, paths: string[]) =>
    importLocalVideoPaths(Array.isArray(paths) ? paths : [])
  )
  ipcMain.handle('localVideos:syncFolders', () => syncLocalVideoFolders())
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
  ipcMain.handle('localVideos:openFolder', (_event, id: number) => openLocalVideoInFolder(id))
  ipcMain.handle('localVideos:openExternal', (_event, id: number) => openLocalVideoExternal(id))
  ipcMain.handle('localVideos:analyze', (_event, ids: number[], providerId?: string | null) =>
    analyzeLocalVideos(Array.isArray(ids) ? ids : [], providerId)
  )
  ipcMain.handle('localVideos:stopAnalysis', () => stopLocalVideoAnalysis())
  ipcMain.handle('localVideos:getAnalyzingIds', () => getAnalyzingLocalVideoIds())
}
