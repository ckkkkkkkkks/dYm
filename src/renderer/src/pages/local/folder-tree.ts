import type { LocalVideoItem } from '@shared/local-videos'

export interface FolderTreeNode {
  /** 规范化完整目录路径 */
  path: string
  /** 显示名（通常是该层目录名） */
  name: string
  /** 直接位于该目录下的视频 */
  directVideos: LocalVideoItem[]
  /** 含所有子目录在内的视频总数 */
  totalCount: number
  /** 含所有子目录在内的全部视频 ID */
  allIds: number[]
  /** 含所有子目录在内的未分析/失败视频 ID */
  unanalyzedIds: number[]
  /** 含所有子目录在内的视频列表（按当前顺序） */
  allVideos: LocalVideoItem[]
  /** 最多 4 张封面 URL，用于文件夹卡片拼图预览 */
  previewCovers: string[]
  children: FolderTreeNode[]
}

interface RawNode {
  path: string
  name: string
  directVideos: LocalVideoItem[]
  children: Map<string, RawNode>
}

export function normalizeFolderPath(folder: string): string {
  const trimmed = (folder || '').trim().replace(/[\\/]+$/, '')
  return trimmed
}

function splitSegments(folder: string): { key: string; name: string }[] {
  const norm = normalizeFolderPath(folder)
  if (!norm) return []
  const isUnc = norm.startsWith('\\\\')
  const isPosixRoot = norm.startsWith('/')
  const sep = norm.includes('\\') ? '\\' : '/'
  const cleaned = isUnc ? norm.slice(2) : isPosixRoot ? norm.slice(1) : norm
  const parts = cleaned.split(/[\\/]+/).filter(Boolean)
  const out: { key: string; name: string }[] = []
  let acc = ''
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (i === 0) {
      acc = isUnc ? `\\\\${part}` : isPosixRoot ? `/${part}` : part
    } else {
      acc = `${acc}${sep}${part}`
    }
    out.push({ key: acc, name: part })
  }
  return out
}

function isDriveOnly(name: string): boolean {
  return /^[A-Za-z]:$/.test(name)
}

export type FolderSortMode = 'name' | 'count_desc' | 'count_asc'

function compareFolderNodes(
  a: FolderTreeNode,
  b: FolderTreeNode,
  sortMode: FolderSortMode
): number {
  if (sortMode === 'count_desc' && b.totalCount !== a.totalCount) {
    return b.totalCount - a.totalCount
  }
  if (sortMode === 'count_asc' && a.totalCount !== b.totalCount) {
    return a.totalCount - b.totalCount
  }
  return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
}

function finalizeNode(raw: RawNode, sortMode: FolderSortMode): FolderTreeNode {
  const finalizedChildren = Array.from(raw.children.values())
    .map((child) => finalizeNode(child, sortMode))
    .sort((a, b) => compareFolderNodes(a, b, sortMode))

  // 路径压缩：如果当前目录本身没有直接视频且只有一个子目录，直接折叠掉多余的空中间层
  if (raw.directVideos.length === 0 && finalizedChildren.length === 1) {
    return finalizedChildren[0]
  }

  const allVideos: LocalVideoItem[] = [...raw.directVideos]
  const allIds: number[] = raw.directVideos.map((v) => v.id)
  const unanalyzedIds: number[] = raw.directVideos
    .filter((v) => v.analysis_status === 'idle' || v.analysis_status === 'failed')
    .map((v) => v.id)
  const previewCovers: string[] = []

  for (const v of raw.directVideos) {
    if (v.cover_url_path && previewCovers.length < 4) previewCovers.push(v.cover_url_path)
  }

  for (const child of finalizedChildren) {
    allVideos.push(...child.allVideos)
    allIds.push(...child.allIds)
    unanalyzedIds.push(...child.unanalyzedIds)
    for (const cover of child.previewCovers) {
      if (previewCovers.length < 4 && !previewCovers.includes(cover)) {
        previewCovers.push(cover)
      }
    }
  }

  return {
    path: raw.path,
    name: raw.name,
    directVideos: raw.directVideos,
    totalCount: allVideos.length,
    allIds,
    unanalyzedIds,
    allVideos,
    previewCovers,
    children: finalizedChildren
  }
}

/**
 * 把本地视频列表按磁盘路径构造成树形文件夹结构：
 * - 自动合并没有直接视频的单一中间层目录
 * - 顶层纯盘符（如 E:）且无直接视频时，把它的子文件夹直接提升为顶层，减少无意义点击
 */
export function buildFolderTree(
  videos: LocalVideoItem[],
  sortMode: FolderSortMode = 'name'
): {
  roots: FolderTreeNode[]
  looseVideos: LocalVideoItem[]
} {
  const topMap = new Map<string, RawNode>()
  const looseVideos: LocalVideoItem[] = []

  for (const video of videos) {
    const segments = splitSegments(video.folder)
    if (segments.length === 0) {
      looseVideos.push(video)
      continue
    }

    let currentMap = topMap
    let currentNode: RawNode | null = null
    for (const seg of segments) {
      const lookup = seg.key.toLowerCase()
      let next = currentMap.get(lookup)
      if (!next) {
        next = {
          path: seg.key,
          name: seg.name,
          directVideos: [],
          children: new Map()
        }
        currentMap.set(lookup, next)
      }
      currentNode = next
      currentMap = next.children
    }
    currentNode?.directVideos.push(video)
  }

  const rawRoots = Array.from(topMap.values()).map((node) => finalizeNode(node, sortMode))
  const promoted: FolderTreeNode[] = []
  for (const node of rawRoots) {
    if (isDriveOnly(node.name) && node.directVideos.length === 0 && node.children.length > 0) {
      promoted.push(...node.children)
    } else {
      promoted.push(node)
    }
  }

  promoted.sort((a, b) => compareFolderNodes(a, b, sortMode))
  return { roots: promoted, looseVideos }
}

/** 查找某个路径对应的节点以及从根到它的面包屑路径 */
export function findFolderTrail(
  roots: FolderTreeNode[],
  targetPath: string
): FolderTreeNode[] | null {
  if (!targetPath) return []
  const targetLower = targetPath.toLowerCase()

  const dfs = (nodes: FolderTreeNode[], trail: FolderTreeNode[]): FolderTreeNode[] | null => {
    for (const node of nodes) {
      const nextTrail = [...trail, node]
      if (node.path.toLowerCase() === targetLower) return nextTrail
      const found = dfs(node.children, nextTrail)
      if (found) return found
    }
    return null
  }

  return dfs(roots, [])
}
