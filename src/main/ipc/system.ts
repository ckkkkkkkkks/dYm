import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import os from 'os'
import { join } from 'path'
import {
  addMediaBookmark,
  deleteMediaBookmark,
  getDatabase,
  getDashboardOverview,
  getDownloadTrend,
  getSetting,
  getUserVideoDistribution,
  getTopTags,
  getContentLevelDistribution,
  listMediaBookmarks,
  runGlobalSearch
} from '../database'
import { blockCustomProtocols } from '../utils/block-protocols'
import { getWebServerInfo } from '../services/web/server'
import {
  backupDatabaseToDialog,
  exportMetadataToDialog,
  getBackupConfig,
  importMetadataFromDialog,
  openAutoBackupDirectory,
  restoreDatabaseFromDialog,
  runRollingBackupNow,
  saveBackupConfig
} from '../services/backup'
import type { BackupConfig } from '../../shared/backup'
import type { MediaBookmarkItemType } from '../../shared/bookmarks'

export function registerSystemIpc(): void {
  // Database IPC handlers
  ipcMain.handle('db:execute', (_event, sql: string, params?: unknown[]) => {
    const db = getDatabase()
    const stmt = db.prepare(sql)
    return params ? stmt.run(...params) : stmt.run()
  })

  ipcMain.handle('db:query', (_event, sql: string, params?: unknown[]) => {
    const db = getDatabase()
    const stmt = db.prepare(sql)
    return params ? stmt.all(...params) : stmt.all()
  })

  ipcMain.handle('db:queryOne', (_event, sql: string, params?: unknown[]) => {
    const db = getDatabase()
    const stmt = db.prepare(sql)
    return params ? stmt.get(...params) : stmt.get()
  })

  // Open data directory
  ipcMain.handle('system:openDataDirectory', async () => {
    const failure = await shell.openPath(app.getPath('userData'))
    if (failure) throw new Error(failure)
  })

  // Open URL in app browser (reuse douyin login session)
  ipcMain.handle('system:openInAppBrowser', (_event, url: string, title?: string) => {
    const partition = 'persist:douyin-login'
    const win = new BrowserWindow({
      width: 1200,
      height: 800,
      title: title || '抖音',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true
      }
    })
    blockCustomProtocols(win)
    win.loadURL(url)
  })

  // System resource IPC handlers
  let lastCpuInfo = os.cpus()

  ipcMain.handle('system:getResourceUsage', () => {
    // Calculate CPU usage
    const currentCpuInfo = os.cpus()

    let totalIdle = 0
    let totalTick = 0

    for (let i = 0; i < currentCpuInfo.length; i++) {
      const cpu = currentCpuInfo[i]
      const lastCpu = lastCpuInfo[i]

      const idleDiff = cpu.times.idle - lastCpu.times.idle
      const totalDiff =
        cpu.times.user -
        lastCpu.times.user +
        cpu.times.nice -
        lastCpu.times.nice +
        cpu.times.sys -
        lastCpu.times.sys +
        cpu.times.idle -
        lastCpu.times.idle +
        cpu.times.irq -
        lastCpu.times.irq

      totalIdle += idleDiff
      totalTick += totalDiff
    }

    lastCpuInfo = currentCpuInfo

    const cpuUsage = totalTick > 0 ? Math.round(((totalTick - totalIdle) / totalTick) * 100) : 0

    // Calculate memory usage
    const totalMem = os.totalmem()
    const freeMem = os.freemem()
    const usedMem = totalMem - freeMem
    const memoryUsage = Math.round((usedMem / totalMem) * 100)

    return {
      cpuUsage: Math.min(100, Math.max(0, cpuUsage)),
      memoryUsage,
      memoryUsed: Math.round((usedMem / 1024 / 1024 / 1024) * 10) / 10,
      memoryTotal: Math.round((totalMem / 1024 / 1024 / 1024) * 10) / 10
    }
  })
  ipcMain.handle('system:getWebServerInfo', () => getWebServerInfo())

  // 数据库热备份与元数据导入导出
  ipcMain.handle('system:getBackupConfig', () => getBackupConfig())
  ipcMain.handle(
    'system:saveBackupConfig',
    (_event, patch: Partial<Pick<BackupConfig, 'enabled' | 'dir' | 'keep'>>) =>
      saveBackupConfig(patch)
  )
  ipcMain.handle('system:backupDatabase', () => backupDatabaseToDialog())
  ipcMain.handle('system:restoreDatabase', () => restoreDatabaseFromDialog())
  ipcMain.handle('system:openAutoBackupDir', () => openAutoBackupDirectory())
  ipcMain.handle('system:runRollingBackupNow', () => runRollingBackupNow())
  ipcMain.handle('system:exportMetadata', () => exportMetadataToDialog())
  ipcMain.handle('system:importMetadata', () => importMetadataFromDialog())

  // 播放器时间点书签
  ipcMain.handle(
    'bookmarks:list',
    (_event, itemType: MediaBookmarkItemType, itemId: number) => listMediaBookmarks(itemType, itemId)
  )
  ipcMain.handle(
    'bookmarks:add',
    (_event, itemType: MediaBookmarkItemType, itemId: number, timeSec: number, label?: string) =>
      addMediaBookmark(itemType, itemId, timeSec, label ?? '')
  )
  ipcMain.handle('bookmarks:delete', (_event, id: number) => deleteMediaBookmark(id))

  // 播放器原画截图保存
  ipcMain.handle(
    'media:saveScreenshot',
    (_event, dataUrl: string, suggestedName: string): { path: string; dir: string } => {
      const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(dataUrl || '')
      if (!match) throw new Error('无效的截图数据')
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1]
      const buf = Buffer.from(match[2], 'base64')
      const customDir = (getSetting('screenshot_dir') || '').trim()
      const dir = customDir || join(app.getPath('pictures'), 'dYm-Screenshots')
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      const safeName = (suggestedName || 'screenshot')
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/[. ]+$/g, '')
        .slice(0, 80)
      const now = new Date()
      const pad = (n: number): string => String(n).padStart(2, '0')
      const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
      const dest = join(dir, `${safeName}_${ts}.${ext}`)
      writeFileSync(dest, buf)
      return { path: dest, dir }
    }
  )
  ipcMain.handle('media:revealPath', (_event, targetPath: string) => {
    if (targetPath && existsSync(targetPath)) {
      shell.showItemInFolder(targetPath)
    }
  })

  // 全局快捷搜索（Ctrl+K）
  ipcMain.handle('search:global', (_event, query: string, limitPerGroup?: number) =>
    runGlobalSearch(typeof query === 'string' ? query : '', limitPerGroup)
  )

  // Dashboard
  ipcMain.handle('dashboard:getOverview', () => getDashboardOverview())
  ipcMain.handle('dashboard:getDownloadTrend', (_event, days?: number) => getDownloadTrend(days))
  ipcMain.handle('dashboard:getUserDistribution', (_event, limit?: number) =>
    getUserVideoDistribution(limit)
  )
  ipcMain.handle('dashboard:getTopTags', (_event, limit?: number) => getTopTags(limit))
  ipcMain.handle('dashboard:getContentLevelDistribution', () => getContentLevelDistribution())
}
