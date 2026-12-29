import type { AnalysisChapter, AnalysisStage, TranscriptSegment } from './analysis'

export type LocalVideoAnalysisStatus = 'idle' | 'analyzing' | 'done' | 'failed'

export interface LocalVideoItem {
  id: number
  file_path: string
  /** 供 local://file/ 协议直接加载的 URL 路径 */
  file_url_path: string
  title: string
  folder: string
  cover_path: string
  /** 供 local://file/ 协议直接加载的封面 URL 路径 */
  cover_url_path: string
  /** 封面版本号（重设封面后递增，强制浏览器刷新缩略图） */
  cover_version?: number
  file_size: number
  file_hash: string
  /** 磁盘上原文件当前是否已丢失/不可访问（由同步目录或操作探测更新） */
  file_missing: boolean
  duration: number
  width: number
  height: number
  rating: string
  manual_tags: string[]
  remark: string
  /** 上次播放进度（秒），长视频续播用 */
  last_position: number
  /** 累计播放次数 */
  play_count: number
  /** 最近一次观看时间戳（Unix 秒，0 表示未看过） */
  last_played_at: number
  analysis_status: LocalVideoAnalysisStatus
  analysis_error: string | null
  analysis_model: string | null
  analysis_summary: string | null
  analysis_content: string | null
  analysis_category: string | null
  analysis_scene: string | null
  analysis_content_level: number | null
  analysis_tags: string[]
  /** 列表接口返回空数组以降低 8000+ 规模内存与传输开销，点开播放详情按需加载 */
  analysis_chapters: AnalysisChapter[]
  analysis_transcript: TranscriptSegment[]
  analyzed_at: number | null
  created_at: number
  updated_at: number
}

export interface LocalVideoImportResult {
  imported: number
  moved: number
  skipped: number
  total: number
}

export interface LocalVideoSyncResult {
  scannedRoots: number
  moved: number
  added: number
  missing: number
}

export interface LocalVideoMoveResult {
  canceled: boolean
  moved: number
  skipped: number
  failed: number
  targetDir: string
  errors?: string[]
}

export interface LocalVideoRenameFolderResult {
  oldPath: string
  newPath: string
  updated: number
}

export interface LocalVideoBatchRenameItem {
  id: number
  newTitle: string
}

export interface LocalVideoBatchRenameResult {
  renamed: number
  skipped: number
  failed: number
  errors: string[]
}

export type LocalVideoArchiveStructure = 'flat' | 'by_rating' | 'by_tag' | 'by_rating_tag'

export interface LocalVideoArchiveOptions {
  ids: number[]
  targetDir?: string
  mode: 'copy' | 'move'
  structure: LocalVideoArchiveStructure
}

export interface LocalVideoArchiveResult {
  canceled: boolean
  processed: number
  skipped: number
  failed: number
  targetDir: string
  errors: string[]
}

export interface LocalVideoDuplicateGroup {
  key: string
  file_hash: string
  file_size: number
  reclaimableBytes: number
  items: LocalVideoItem[]
}

export interface LocalVideoDuplicateScanResult {
  groups: LocalVideoDuplicateGroup[]
  totalDuplicateFiles: number
  totalReclaimableBytes: number
}

export interface LocalVideoRootInfo {
  path: string
  exists: boolean
  videoCount: number
}

export interface LocalVideoCodecInfo {
  container: string
  videoCodec: string
  videoProfile: string
  pixFmt: string
  audioCodec: string
  width: number
  height: number
  duration: number
  diagnosis: string
  recommendedMode: 'remux' | 'transcode'
}

export interface LocalVideoConvertStartResult {
  started: number
}

/** 当前本机内置播放器（Chromium/Electron）实测支持的视频解码能力 */
export interface LocalVideoPlaybackCaps {
  hevc8Bit: boolean
  hevc10Bit: boolean
  vp9: boolean
  av1: boolean
}

export interface IncompatibleLocalVideoItem {
  id: number
  title: string
  folder: string
  file_path: string
  file_url_path: string
  cover_url_path: string
  file_size: number
  duration: number
  width: number
  height: number
  rating: string
  ext: string
  videoCodec: string
  audioCodec: string
  pixFmt: string
  diagnosis: string
  recommendedMode: 'remux' | 'transcode'
}

export interface IncompatibleScanResult {
  total: number
  scanned: number
  canceled: boolean
  remuxCount: number
  transcodeCount: number
  items: IncompatibleLocalVideoItem[]
}

export interface LocalVideoProgressEvent {
  id: number
  status: LocalVideoAnalysisStatus
  stage?: AnalysisStage
  detail?: string
  error?: string
  /** 为 true 表示后台逐个探测时长/生成封面完成，携带最新条目供界面局部刷新 */
  metaUpdated?: boolean
  item?: LocalVideoItem
  metaPending?: number
  /** 转码为通用 MP4 进度事件 */
  converting?: boolean
  convertPercent?: number
  convertDetail?: string
  convertDone?: boolean
  convertError?: string
  /** 保留原文件模式下新生成的条目（非替换） */
  convertedNewItem?: LocalVideoItem
  /** 不兼容格式全库扫描进度 */
  formatScan?: {
    scanned: number
    total: number
    found: number
    done: boolean
    canceled?: boolean
  }
}
