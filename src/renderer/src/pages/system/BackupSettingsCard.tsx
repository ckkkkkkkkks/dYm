import { useEffect, useState } from 'react'
import {
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Upload
} from 'lucide-react'
import { toast } from 'sonner'
import { formatBytes } from '@/lib/format'
import type { BackupConfig } from '@shared/backup'

export function BackupSettingsCard(): React.JSX.Element {
  const [config, setConfig] = useState<BackupConfig>({
    enabled: false,
    dir: '',
    keep: 5,
    lastBackupAt: null
  })
  const [loading, setLoading] = useState(true)
  const [backingUpDb, setBackingUpDb] = useState(false)
  const [restoringDb, setRestoringDb] = useState(false)
  const [runningRolling, setRunningRolling] = useState(false)
  const [exportingMeta, setExportingMeta] = useState(false)
  const [importingMeta, setImportingMeta] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)

  useEffect(() => {
    void window.api.system
      .getBackupConfig()
      .then((cfg) => setConfig(cfg))
      .catch((error) => toast.error(`加载备份配置失败：${(error as Error).message}`))
      .finally(() => setLoading(false))
  }, [])

  const updateConfig = async (
    patch: Partial<Pick<BackupConfig, 'enabled' | 'dir' | 'keep'>>
  ): Promise<void> => {
    setSavingConfig(true)
    try {
      const next = await window.api.system.saveBackupConfig(patch)
      setConfig(next)
      toast.success('备份设置已保存')
    } catch (error) {
      toast.error(`保存失败：${(error as Error).message}`)
    } finally {
      setSavingConfig(false)
    }
  }

  const handlePickAutoBackupDir = async (): Promise<void> => {
    try {
      const dir = await window.api.system.openDirectoryDialog()
      if (dir) {
        await updateConfig({ dir })
      }
    } catch (error) {
      toast.error(`选择目录失败：${(error as Error).message}`)
    }
  }

  const handleBackupDatabase = async (): Promise<void> => {
    if (backingUpDb) return
    setBackingUpDb(true)
    try {
      const res = await window.api.system.backupDatabase()
      if (!res.canceled) {
        toast.success(
          `完整数据库备份已保存${res.size ? `（${formatBytes(res.size)}）` : ''}`,
          { description: res.path }
        )
      }
    } catch (error) {
      toast.error(`备份数据库失败：${(error as Error).message}`)
    } finally {
      setBackingUpDb(false)
    }
  }

  const handleRestoreDatabase = async (): Promise<void> => {
    if (restoringDb) return
    const ok = window.confirm(
      '即将选择 .db 备份文件还原整个数据库。\n\n还原前软件会自动把当前数据库热备到 pre-restore-backups 目录，还原完成后应用会自动重启。确定继续吗？'
    )
    if (!ok) return
    setRestoringDb(true)
    try {
      const res = await window.api.system.restoreDatabase()
      if (!res.canceled) {
        toast.success('数据库还原成功，应用正在重启…', {
          description: res.preRestoreBackupPath
            ? `原库安全备份：${res.preRestoreBackupPath}`
            : undefined
        })
      }
    } catch (error) {
      toast.error(`还原数据库失败：${(error as Error).message}`)
    } finally {
      setRestoringDb(false)
    }
  }

  const handleOpenAutoBackupDir = async (): Promise<void> => {
    try {
      await window.api.system.openAutoBackupDir()
    } catch (error) {
      toast.error(`打开备份目录失败：${(error as Error).message}`)
    }
  }

  const handleRunRollingNow = async (): Promise<void> => {
    if (runningRolling) return
    setRunningRolling(true)
    try {
      const res = await window.api.system.runRollingBackupNow()
      const fresh = await window.api.system.getBackupConfig()
      setConfig(fresh)
      toast.success(`自动备份已完成（${formatBytes(res.size)}）`, { description: res.path })
    } catch (error) {
      toast.error(`执行自动备份失败：${(error as Error).message}`)
    } finally {
      setRunningRolling(false)
    }
  }

  const handleExportMetadata = async (): Promise<void> => {
    if (exportingMeta) return
    setExportingMeta(true)
    try {
      const res = await window.api.system.exportMetadata()
      if (!res.canceled) {
        toast.success(
          `已导出 ${res.userCount} 位创作者、${res.postCount} 个作品、${res.localVideoCount} 个本地视频的评级与标签`,
          { description: res.path }
        )
      }
    } catch (error) {
      toast.error(`导出元数据失败：${(error as Error).message}`)
    } finally {
      setExportingMeta(false)
    }
  }

  const handleImportMetadata = async (): Promise<void> => {
    if (importingMeta) return
    setImportingMeta(true)
    try {
      const res = await window.api.system.importMetadata()
      if (!res.canceled) {
        toast.success(
          `元数据恢复完成：更新 ${res.usersUpdated} 位创作者、${res.postsUpdated} 个作品、${res.localVideosUpdated} 个本地视频`
        )
      }
    } catch (error) {
      toast.error(`导入元数据失败：${(error as Error).message}`)
    } finally {
      setImportingMeta(false)
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#E5E5E7] bg-white p-6 text-sm text-[#6E6E73]">
        加载备份配置中…
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* 手动完整热备份 + 轻量元数据导出/恢复 */}
      <div className="rounded-2xl border border-[#E5E5E7] bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Database className="h-5 w-5 text-[#0A84FF]" />
          <h2 className="text-base font-semibold text-[#1D1D1F]">一键备份与迁移</h2>
        </div>

        <div className="divide-y divide-[#E5E5E7]">
          <div className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-sm font-medium text-[#1D1D1F]">导出完整数据库（热备份 .db）</p>
              <p className="mt-1 text-xs text-[#6E6E73]">
                采用 SQLite 在线热备份，包含全部创作者、作品、评级、AI 分析、直播记录与本地视频库；重装系统后放回数据目录即可完整还原。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={backingUpDb}
                onClick={() => void handleBackupDatabase()}
                className="flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[#0A84FF] px-4 text-sm font-medium text-white hover:bg-[#0060D5] disabled:opacity-50"
              >
                {backingUpDb ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <HardDriveDownload className="h-4 w-4" />
                )}
                导出完整备份
              </button>
              <button
                type="button"
                disabled={restoringDb}
                onClick={() => void handleRestoreDatabase()}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E5E7] bg-white px-3.5 text-sm font-medium text-[#1D1D1F] hover:bg-[#F2F2F4] disabled:opacity-50"
              >
                {restoringDb ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                还原 .db 备份
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-sm font-medium text-[#1D1D1F]">评级、备注与手动标签（JSON）</p>
              <p className="mt-1 text-xs text-[#6E6E73]">
                轻量级 JSON 快照，记录所有创作者/作品/本地视频的手动评级、备注、手动标签及同步设置；重建数据库或换机时可一键无损回填。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={exportingMeta}
                onClick={() => void handleExportMetadata()}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E5E7] bg-white px-3.5 text-sm font-medium text-[#1D1D1F] hover:bg-[#F2F2F4] disabled:opacity-50"
              >
                {exportingMeta ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                导出 JSON
              </button>
              <button
                type="button"
                disabled={importingMeta}
                onClick={() => void handleImportMetadata()}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-[#0A84FF]/40 bg-[#E8F0FE] px-3.5 text-sm font-medium text-[#0A84FF] hover:bg-[#D2E3FC] disabled:opacity-50"
              >
                {importingMeta ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                导入恢复
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 每日自动滚动备份 */}
      <div className="rounded-2xl border border-[#E5E5E7] bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#22C55E]" />
          <h2 className="text-base font-semibold text-[#1D1D1F]">每日自动滚动备份</h2>
        </div>

        <div className="divide-y divide-[#E5E5E7]">
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <p className="text-sm font-medium text-[#1D1D1F]">启动时自动备份数据库</p>
              <p className="mt-1 text-xs text-[#6E6E73]">
                强烈建议将备份目录设在非系统盘（如 E 盘视频目录旁），每天最多自动备份一次并自动清理过期备份，重装系统永不丢库。
              </p>
            </div>
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void updateConfig({ enabled: !config.enabled })}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                config.enabled ? 'bg-[#0A84FF]' : 'bg-[#D1D1D6]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  config.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="space-y-3 py-4">
            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <span className="w-28 shrink-0 text-sm text-[#1D1D1F]">备份保存目录</span>
              <input
                readOnly
                value={config.dir}
                placeholder="尚未选择备份目录（建议选 D/E 盘）"
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#E5E5E7] bg-[#F5F5F7] px-3 text-xs text-[#1D1D1F]"
              />
              <button
                type="button"
                onClick={() => void handlePickAutoBackupDir()}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E5E7] bg-white px-3 text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F4]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                选择文件夹
              </button>
              {config.dir && (
                <button
                  type="button"
                  onClick={() => void handleOpenAutoBackupDir()}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E5E7] bg-white px-3 text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F4]"
                  title="在资源管理器中打开备份目录"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  打开目录
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="w-28 shrink-0 text-sm text-[#1D1D1F]">最多保留份数</span>
              <select
                value={config.keep}
                disabled={savingConfig}
                onChange={(e) => void updateConfig({ keep: Number(e.target.value) })}
                className="h-9 rounded-lg border border-[#E5E5E7] bg-white px-3 text-xs text-[#1D1D1F]"
              >
                {[3, 5, 7, 10, 15, 30].map((n) => (
                  <option key={n} value={n}>
                    保留最近 {n} 份
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!config.dir || runningRolling}
                onClick={() => void handleRunRollingNow()}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E5E7] bg-white px-3 text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F4] disabled:opacity-40"
              >
                {runningRolling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <HardDriveDownload className="h-3.5 w-3.5" />
                )}
                立即执行一次备份
              </button>
              <span className="text-xs text-[#A1A1A6]">
                {config.lastBackupAt
                  ? `上次备份：${new Date(config.lastBackupAt).toLocaleString()}`
                  : '尚未执行过自动备份'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
