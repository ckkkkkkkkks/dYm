export interface BackupConfig {
  enabled: boolean
  dir: string
  keep: number
  lastBackupAt: number | null
}

export interface BackupDatabaseResult {
  canceled: boolean
  path?: string
  size?: number
}

export interface RestoreDatabaseResult {
  canceled: boolean
  preRestoreBackupPath?: string
}

export interface MetadataExportResult {
  canceled: boolean
  path?: string
  userCount: number
  postCount: number
  localVideoCount: number
}

export interface MetadataImportResult {
  canceled: boolean
  usersUpdated: number
  postsUpdated: number
  localVideosUpdated: number
}
