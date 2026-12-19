import { ipcMain, shell } from 'electron'
import { join, resolve, sep } from 'path'
import { existsSync, readdirSync, statSync, rmSync } from 'fs'
import { cp, mkdir, readdir, rm, stat } from 'fs/promises'
import {
  getAllUsers,
  getAllPosts,
  getAllTags,
  deletePost,
  getPostById,
  getPostsByUserId,
  fixAllPostTitles,
  deletePostsByUserId,
  getMigrationCount,
  getMigrationSecUids,
  batchReplacePaths,
  getPostsByUserIdAll,
  deletePostByAwemeId,
  getAwemeIdsWithCloudCopy,
  setPostRating,
  batchSetPostRating,
  type PostFilters,
  type PostSortConfig
} from '../database'
import { deleteCloudCopy, forgetCloudCopy } from '../services/storage/lifecycle'
import {
  findCoverFile,
  findMediaFiles,
  fromUrlPath,
  getDownloadPath,
  resolvePostFolder,
  toUrlPath
} from '../services/media'
import { extractVideoFrameCover } from '../services/download/video-cover'
import { assertFolderName, assertSecUid } from '../utils/path-segment'
import { checkPostFileIntegrity, cleanupFailedDownload } from '../services/download/validator'

// 文件页挂载时会对每个用户遍历全部作品目录做 stat（几万作品 = 十几万次 stat）；
// 短时间内反复进出文件页直接复用上次结果，删除作品时按作者失效
const FILE_SIZE_CACHE_MS = 60_000
const fileSizeCache = new Map<
  string,
  { at: number; value: { totalSize: number; folderCount: number } }
>()

export function registerPostIpc(): void {
  // Post IPC handlers
  ipcMain.handle(
    'post:getAll',
    (_event, page?: number, pageSize?: number, filters?: PostFilters, sort?: PostSortConfig) =>
      getAllPosts(page, pageSize, filters, sort)
  )
  ipcMain.handle('post:getAllTags', () => getAllTags())
  ipcMain.handle('post:setRating', (_event, id: number, rating: string) =>
    setPostRating(id, rating)
  )
  ipcMain.handle('post:batchSetRating', (_event, ids: number[], rating: string) =>
    batchSetPostRating(ids, rating)
  )
  ipcMain.handle('post:getCoverPath', (_event, secUid: string, folderName: string) =>
    findCoverFile(secUid, folderName)
  )
  ipcMain.handle(
    'post:getCoverPaths',
    (_event, items: { awemeId: string; secUid: string; folderName: string }[]) => {
      const result: Record<string, string> = {}
      if (!Array.isArray(items)) return result
      for (const item of items) {
        if (!item?.awemeId || !item?.secUid || !item?.folderName) continue
        try {
          const cover = findCoverFile(item.secUid, item.folderName)
          if (cover) result[item.awemeId] = cover
        } catch {
          // 单个目录异常不影响整页封面加载
        }
      }
      return result
    }
  )
  ipcMain.handle('post:openExternal', async (_event, secUid: string, folderName: string, awemeType: number) => {
    const media = findMediaFiles(secUid, folderName, awemeType)
    const targetUrl =
      media?.type === 'video' ? media.video : media?.images?.[0]
    if (!targetUrl) {
      throw new Error('未找到本地媒体文件（可能位于云端或已被删除）')
    }
    if (/^https?:\/\//i.test(targetUrl)) {
      await shell.openExternal(targetUrl)
      return
    }
    const localPath = fromUrlPath(targetUrl)
    if (!existsSync(localPath)) {
      throw new Error(`本地文件不存在：${localPath}`)
    }
    const failure = await shell.openPath(localPath)
    if (failure) throw new Error(failure)
  })
  ipcMain.handle(
    'post:setCoverAtTime',
    async (_event, postId: number, seconds: number): Promise<string> => {
      const post = getPostById(postId)
      if (!post) throw new Error('作品记录不存在')
      if (post.aweme_type === 68) throw new Error('图集作品不支持截取视频帧作为封面')
      const folderPath = resolvePostFolder(post.sec_uid, post.folder_name)
      if (!folderPath) throw new Error('本地作品目录不存在（云端视频暂不支持截取封面）')
      const safeSec = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0
      const outPath = await extractVideoFrameCover(folderPath, post.aweme_id, safeSec)
      if (!outPath) throw new Error('截取当前画面失败，请重试或换一个时间点')
      return toUrlPath(outPath)
    }
  )
  ipcMain.handle(
    'post:batchDelete',
    async (_event, postIds: number[]): Promise<{ deleted: number; failed: number }> => {
      let deleted = 0
      let failed = 0
      if (!Array.isArray(postIds)) return { deleted, failed }
      for (const postId of postIds) {
        try {
          const post = getPostById(postId)
          if (!post) continue
          fileSizeCache.delete(join(getDownloadPath(), post.sec_uid))
          if (post.folder_name) {
            const folderPath = join(getDownloadPath(), post.sec_uid, post.folder_name)
            await rm(folderPath, { recursive: true, force: true })
          }
          await deleteCloudCopy(post.aweme_id)
          deletePost(postId)
          deleted++
        } catch (error) {
          console.error(`[IPC] batchDelete post ${postId} failed:`, error)
          failed++
        }
      }
      return { deleted, failed }
    }
  )
  ipcMain.handle(
    'post:getMediaFiles',
    (_event, secUid: string, folderName: string, awemeType: number) =>
      findMediaFiles(secUid, folderName, awemeType)
  )
  ipcMain.handle('post:openFolder', async (_event, secUid: string, folderName: string) => {
    assertSecUid(secUid)
    const folderPath = join(getDownloadPath(), secUid, assertFolderName(folderName))
    // 具体文件夹不存在时退回作者目录
    const userPath = join(getDownloadPath(), secUid)
    const target = existsSync(folderPath) ? folderPath : existsSync(userPath) ? userPath : null
    if (!target) {
      throw new Error(`目录不存在：${folderPath}`)
    }
    // openPath 失败时 resolve 一个错误字符串而不是 reject
    const failure = await shell.openPath(target)
    if (failure) throw new Error(failure)
  })

  ipcMain.handle(
    'post:deleteAlbumImage',
    async (
      _event,
      postId: number,
      imageUrlPath: string,
      videoUrlPath?: string | null
    ): Promise<{ remainingImages: number; deletedPost: boolean }> => {
      const post = getPostById(postId)
      if (!post) throw new Error('作品记录不存在')
      if (post.aweme_type !== 68) throw new Error('仅图集作品支持删除单张图片')

      const folderPath = resolvePostFolder(post.sec_uid, post.folder_name)
      if (!folderPath) throw new Error('本地作品目录不存在（云端图集暂不支持删除单张）')

      const resolvedFolder = resolve(folderPath)
      const targetImage = resolve(fromUrlPath(imageUrlPath))
      if (!targetImage.startsWith(resolvedFolder + sep)) {
        throw new Error('文件路径不在当前作品目录内')
      }
      if (!existsSync(targetImage)) {
        throw new Error('图片文件不存在或已被删除')
      }

      await rm(targetImage, { force: true })

      if (videoUrlPath) {
        const targetVideo = resolve(fromUrlPath(videoUrlPath))
        if (targetVideo.startsWith(resolvedFolder + sep) && existsSync(targetVideo)) {
          await rm(targetVideo, { force: true })
        }
      }

      fileSizeCache.delete(join(getDownloadPath(), post.sec_uid))

      const remainingFiles = readdirSync(resolvedFolder)
      const remainingImages = remainingFiles.filter(
        (f) => /\.(webp|jpg|jpeg|png)$/i.test(f) && !f.includes('_cover')
      )

      if (remainingImages.length === 0) {
        await rm(resolvedFolder, { recursive: true, force: true })
        await deleteCloudCopy(post.aweme_id)
        deletePost(postId)
        return { remainingImages: 0, deletedPost: true }
      }

      // 清理残留的旧 *_cover.*（原首图副本），确保封面和磁盘文件与剩余图片保持一致
      for (const file of remainingFiles) {
        if (file.includes('_cover.')) {
          await rm(join(resolvedFolder, file), { force: true })
        }
      }

      return { remainingImages: remainingImages.length, deletedPost: false }
    }
  )

  // Files management IPC handlers
  ipcMain.handle(
    'files:getUserPosts',
    (_event, userId: number, page?: number, pageSize?: number, sort?: PostSortConfig) =>
      getPostsByUserId(userId, page, pageSize, sort)
  )

  // 批量修复历史视频标题（从 _desc.txt 回填原始文案）
  ipcMain.handle('files:fixAllTitles', async () => {
    try {
      const result = fixAllPostTitles()
      return { success: true, result }
    } catch (error) {
      console.error('[IPC] fixAllTitles failed:', error)
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('files:getFileSizes', async (_event, secUid: string) => {
    const basePath = join(getDownloadPath(), assertSecUid(secUid))
    if (!existsSync(basePath)) return { totalSize: 0, folderCount: 0 }
    const cached = fileSizeCache.get(basePath)
    if (cached && Date.now() - cached.at < FILE_SIZE_CACHE_MS) return cached.value
    let totalSize = 0
    let folderCount = 0
    try {
      // 用异步 fs 遍历，避免同步 statSync 阻塞主进程事件循环导致全局卡顿
      const folders = await readdir(basePath, { withFileTypes: true })
      for (const folder of folders) {
        if (!folder.isDirectory()) continue
        folderCount++
        const folderPath = join(basePath, folder.name)
        try {
          const files = await readdir(folderPath)
          const sizes = await Promise.all(
            files.map((file) =>
              stat(join(folderPath, file))
                .then((s) => s.size)
                .catch(() => 0)
            )
          )
          totalSize += sizes.reduce((sum, size) => sum + size, 0)
        } catch {
          /* skip */
        }
      }
    } catch {
      /* skip */
    }
    const value = { totalSize, folderCount }
    fileSizeCache.set(basePath, { at: Date.now(), value })
    return value
  })

  ipcMain.handle('files:getPostSize', (_event, secUid: string, folderName: string) => {
    const folderPath = join(getDownloadPath(), assertSecUid(secUid), assertFolderName(folderName))
    if (!existsSync(folderPath)) return 0
    let total = 0
    try {
      const files = readdirSync(folderPath)
      for (const file of files) {
        try {
          total += statSync(join(folderPath, file)).size
        } catch {
          /* skip */
        }
      }
    } catch {
      /* skip */
    }
    return total
  })

  ipcMain.handle('files:deletePost', async (_event, postId: number) => {
    const post = getPostById(postId)
    if (!post) return false
    fileSizeCache.delete(join(getDownloadPath(), post.sec_uid))
    // 先删文件再删记录：文件被占用（Windows EBUSY）时保留记录，用户还能再试；反过来会留下无主文件
    if (post.folder_name) {
      const folderPath = join(getDownloadPath(), post.sec_uid, post.folder_name)
      await rm(folderPath, { recursive: true, force: true })
    }
    await deleteCloudCopy(post.aweme_id)
    deletePost(postId)
    return true
  })

  ipcMain.handle('files:deleteUserFiles', async (_event, userId: number, secUid: string) => {
    const userDir = join(getDownloadPath(), assertSecUid(secUid))
    fileSizeCache.delete(userDir)
    if (existsSync(userDir)) {
      // 只删作品子目录；头像等用户级文件留下，用户记录本身还在。
      // 几千个作品目录用 rmSync 会把主线程冻住几十秒，改异步逐个删
      for (const entry of await readdir(userDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          await rm(join(userDir, entry.name), { recursive: true, force: true })
        }
      }
    }
    for (const post of getPostsByUserIdAll(userId)) {
      await deleteCloudCopy(post.aweme_id)
    }
    return deletePostsByUserId(userId)
  })

  // Post integrity check & redownload IPC handlers
  ipcMain.handle('post:scanBroken', async () => {
    const downloadPath = getDownloadPath()
    const results: {
      postId: number
      awemeId: string
      nickname: string
      folderPath: string
      reason: string
    }[] = []

    // 有云端副本的作品本地缺文件是正常的（已清理），不算损坏，否则「批量重下」会把它们全删了重下
    const withCloudCopy = getAwemeIdsWithCloudCopy()
    const users = getAllUsers()
    for (const user of users) {
      const posts = getPostsByUserIdAll(user.id)
      for (const post of posts) {
        if (withCloudCopy.has(post.aweme_id)) continue
        const folderPath = join(downloadPath, user.sec_uid, post.folder_name)
        const { valid, reason } = checkPostFileIntegrity(folderPath, post.aweme_type)
        if (!valid) {
          results.push({
            postId: post.id,
            awemeId: post.aweme_id,
            nickname: post.nickname,
            folderPath,
            reason
          })
        }
      }
    }
    return results
  })

  ipcMain.handle('post:redownload', async (_event, awemeId: string) => {
    const post = deletePostByAwemeId(awemeId)
    if (!post) throw new Error('作品记录不存在')
    await forgetCloudCopy(awemeId)

    if (post.video_path) {
      cleanupFailedDownload(post.video_path)
      if (existsSync(post.video_path)) {
        const files = readdirSync(post.video_path)
        const nonTmpFiles = files.filter((f) => !f.endsWith('.tmp'))
        if (nonTmpFiles.length === 0) {
          rmSync(post.video_path, { recursive: true, force: true })
        }
      }
    }

    return { success: true, message: '已删除记录，下次同步时将重新下载' }
  })

  ipcMain.handle('post:batchRedownload', async (_event, awemeIds: string[]) => {
    let success = 0
    let failed = 0

    for (const awemeId of awemeIds) {
      try {
        const post = deletePostByAwemeId(awemeId)
        if (!post) {
          failed++
          continue
        }
        await forgetCloudCopy(awemeId)

        if (post.video_path) {
          cleanupFailedDownload(post.video_path)
          if (existsSync(post.video_path)) {
            const files = readdirSync(post.video_path)
            const nonTmpFiles = files.filter((f) => !f.endsWith('.tmp'))
            if (nonTmpFiles.length === 0) {
              rmSync(post.video_path, { recursive: true, force: true })
            }
          }
        }
        success++
      } catch {
        failed++
      }
    }

    return { success, failed }
  })

  // Migration IPC handler
  ipcMain.handle(
    'migration:execute',
    async (
      _event,
      oldPath: string,
      newPath: string
    ): Promise<{ success: number; failed: number; total: number }> => {
      const secUids = getMigrationSecUids(oldPath)
      const result = { success: 0, failed: 0, total: secUids.length }

      if (secUids.length === 0) return result

      const { rename: fsRename } = await import('fs/promises')
      await mkdir(newPath, { recursive: true })
      const movedSecUids: string[] = []

      for (const secUid of secUids) {
        const sourceDir = join(oldPath, secUid)
        const targetDir = join(newPath, secUid)

        try {
          if (!existsSync(sourceDir)) {
            result.failed++
            continue
          }

          if (existsSync(targetDir)) {
            // Target exists: move individual post folders
            const entries = readdirSync(sourceDir, { withFileTypes: true })
            for (const entry of entries) {
              if (!entry.isDirectory()) continue
              const src = join(sourceDir, entry.name)
              const dst = join(targetDir, entry.name)
              if (existsSync(dst)) continue
              try {
                await fsRename(src, dst)
              } catch {
                // 跨盘 rename 失败退回复制；几十 GB 用 cpSync 会把界面冻住几分钟
                await cp(src, dst, { recursive: true })
                await rm(src, { recursive: true, force: true })
              }
            }
            // Clean up empty source dir
            const remaining = await readdir(sourceDir)
            if (remaining.length === 0) await rm(sourceDir, { force: true })
          } else {
            // Move entire author directory
            try {
              await fsRename(sourceDir, targetDir)
            } catch {
              await cp(sourceDir, targetDir, { recursive: true })
              await rm(sourceDir, { recursive: true, force: true })
            }
          }

          result.success++
          movedSecUids.push(secUid)
        } catch (error) {
          console.error(`[Migration] Failed to migrate ${secUid}:`, error)
          result.failed++
        }
      }

      // 只改真正搬过去的作者；搬失败的仍指向旧目录，文件还在那里
      batchReplacePaths(oldPath, newPath, movedSecUids)

      return result
    }
  )

  // Migration count handler
  ipcMain.handle('migration:getCount', (_event, oldPath: string) => {
    return getMigrationCount(oldPath)
  })
}
