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
  file_size: number
  file_hash: string
  /** 磁盘上原文件当前是否已丢失/不可访问 */
  file_missing: boolean
  duration: number
  width: number
  height: number
  rating: string
  analysis_status: LocalVideoAnalysisStatus
  analysis_error: string | null
  analysis_model: string | null
  analysis_summary: string | null
  analysis_content: string | null
  analysis_category: string | null
  analysis_scene: string | null
  analysis_content_level: number | null
  analysis_tags: string[]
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
}
