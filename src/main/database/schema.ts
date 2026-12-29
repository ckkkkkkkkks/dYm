import type Database from 'better-sqlite3'
import { getDatabase } from './connection'
import { initAiSchema } from './ai-schema'
import { initStorageSchema } from './storage'
import { ANALYSIS_DEFAULTS } from '../../shared/ai'

/**
 * 给已存在的表补列。用 table_info 判断列是否存在，而不是 try/catch 吞掉 ALTER 的所有错误，
 * 这样磁盘满、库被锁等真实故障不会被当成「列已存在」静默跳过。
 */
export function ensureColumn(
  database: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((c) => c.name === column)) return
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

export function initDatabase(): void {
  const database = getDatabase()

  // 系统设置表 - key-value 结构，便于扩展
  database.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)

  // 用户表
  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sec_uid TEXT UNIQUE NOT NULL,
      uid TEXT,
      nickname TEXT,
      signature TEXT,
      avatar TEXT,
      short_id TEXT,
      unique_id TEXT,
      following_count INTEGER DEFAULT 0,
      follower_count INTEGER DEFAULT 0,
      total_favorited INTEGER DEFAULT 0,
      aweme_count INTEGER DEFAULT 0,
      downloaded_count INTEGER DEFAULT 0,
      homepage_url TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)

  // 下载任务表
  database.exec(`
    CREATE TABLE IF NOT EXISTS download_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      concurrency INTEGER DEFAULT 3,
      total_videos INTEGER DEFAULT 0,
      downloaded_videos INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)

  // 迁移：老库补列。列定义与建表语句保持一致
  ensureColumn(database, 'download_tasks', 'concurrency', 'INTEGER DEFAULT 3')
  ensureColumn(database, 'download_tasks', 'auto_sync', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'download_tasks', 'sync_cron', "TEXT DEFAULT ''")
  ensureColumn(database, 'download_tasks', 'last_sync_at', 'INTEGER')

  ensureColumn(database, 'users', 'show_in_home', 'INTEGER DEFAULT 1')
  // 用户级别下载限制，0 表示使用全局设置
  ensureColumn(database, 'users', 'max_download_count', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'users', 'remark', "TEXT DEFAULT ''")
  ensureColumn(database, 'users', 'avatar_path', "TEXT DEFAULT ''")
  ensureColumn(database, 'users', 'auto_sync', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'users', 'sync_cron', "TEXT DEFAULT ''")
  ensureColumn(database, 'users', 'last_sync_at', 'INTEGER')
  ensureColumn(database, 'users', 'sync_status', "TEXT DEFAULT 'idle'")
  ensureColumn(database, 'users', 'live_record', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'users', 'live_check_cron', "TEXT DEFAULT ''")
  ensureColumn(database, 'users', 'live_status', "TEXT DEFAULT 'idle'")
  ensureColumn(database, 'users', 'last_live_at', 'INTEGER')
  ensureColumn(database, 'users', 'platform', "TEXT DEFAULT 'douyin'")
  ensureColumn(database, 'users', 'platform_settings', "TEXT DEFAULT '{}'")
  ensureColumn(database, 'users', 'rating', "TEXT DEFAULT ''")
  // 创作者同步起始发布时间（Unix 秒）：0=跟随全局，-1=强制同步全部历史，>0=仅同步此时间及之后
  ensureColumn(database, 'users', 'sync_after_time', 'INTEGER DEFAULT 0')
  database.exec(`CREATE INDEX IF NOT EXISTS idx_users_rating ON users(rating)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_users_show_in_home ON users(show_in_home)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_users_downloaded_count ON users(downloaded_count DESC)`)

  // 任务-用户关联表
  database.exec(`
    CREATE TABLE IF NOT EXISTS task_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      FOREIGN KEY (task_id) REFERENCES download_tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(task_id, user_id)
    )
  `)

  // 作品表 - 存储下载的视频
  database.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aweme_id TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      sec_uid TEXT NOT NULL,
      nickname TEXT,
      caption TEXT,
      desc TEXT,
      aweme_type INTEGER DEFAULT 0,
      create_time TEXT,
      folder_name TEXT,
      cover_path TEXT,
      video_path TEXT,
      music_path TEXT,
      downloaded_at INTEGER DEFAULT (strftime('%s', 'now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `)

  // 迁移：为 posts 表添加分析结果字段
  ensureColumn(database, 'posts', 'analysis_tags', 'TEXT')
  ensureColumn(database, 'posts', 'analysis_category', 'TEXT')
  ensureColumn(database, 'posts', 'analysis_summary', 'TEXT')
  ensureColumn(database, 'posts', 'analysis_scene', 'TEXT')
  ensureColumn(database, 'posts', 'analysis_content_level', 'INTEGER')
  ensureColumn(database, 'posts', 'analyzed_at', 'INTEGER')
  // 手动标签：与 analysis_tags 同为 JSON 字符串数组格式，默认 NULL
  ensureColumn(database, 'posts', 'manual_tags', 'TEXT')
  // 模型原始输出（JSON 文本）与所用模型：换提示词 / 换模型后可以离线重新解析、对比
  ensureColumn(database, 'posts', 'analysis_raw', 'TEXT')
  ensureColumn(database, 'posts', 'analysis_model', 'TEXT')
  // 媒体元数据：分析分段规划与页面展示用，下载 / 分析时探测后回填
  ensureColumn(database, 'posts', 'duration', 'REAL')
  ensureColumn(database, 'posts', 'width', 'INTEGER')
  ensureColumn(database, 'posts', 'height', 'INTEGER')
  ensureColumn(database, 'posts', 'has_audio', 'INTEGER')
  // 对象存储：null 未上云 / synced 已上云 / cloud_only 本地已清理
  ensureColumn(database, 'posts', 'storage_state', 'TEXT')
  ensureColumn(database, 'posts', 'storage_synced_at', 'INTEGER')
  // 手动 S/A/B/C/D 评级（独立于 AI analysis_content_level，重跑 AI 不会覆盖）
  ensureColumn(database, 'posts', 'rating', "TEXT DEFAULT ''")

  // posts 表索引
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_rating ON posts(rating)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_aweme_type ON posts(aweme_type)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_user_id ON posts(user_id)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_sec_uid ON posts(sec_uid)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_create_time ON posts(create_time DESC)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_analyzed_at ON posts(analyzed_at)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_downloaded_at ON posts(downloaded_at)`)
  // 标签工作台按分类 / 场景分面筛选
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_posts_analysis_category ON posts(analysis_category)`
  )
  database.exec(`CREATE INDEX IF NOT EXISTS idx_posts_analysis_scene ON posts(analysis_scene)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_task_users_task_id ON task_users(task_id)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_task_users_user_id ON task_users(user_id)`)

  // 直播录制记录表
  database.exec(`
    CREATE TABLE IF NOT EXISTS live_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      sec_uid TEXT NOT NULL,
      nickname TEXT,
      room_id TEXT NOT NULL,
      title TEXT,
      quality TEXT,
      cover_path TEXT,
      file_path TEXT,
      file_size INTEGER DEFAULT 0,
      status TEXT DEFAULT 'recording',
      error TEXT,
      started_at INTEGER DEFAULT (strftime('%s', 'now')),
      ended_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `)
  // 本地保存的直播封面图路径
  ensureColumn(database, 'live_records', 'cover_path', 'TEXT')

  database.exec(`CREATE INDEX IF NOT EXISTS idx_live_records_user_id ON live_records(user_id)`)
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_live_records_started_at ON live_records(started_at DESC)`
  )

  // 脚本定时执行计划。脚本本身是磁盘上的文件，不进数据库，这里只按 id 关联：
  // 内置为 builtin:<key>，外部为 external:<文件名>
  database.exec(`
    CREATE TABLE IF NOT EXISTS script_schedules (
      script_id TEXT PRIMARY KEY,
      cron TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    )
  `)

  // 钩子开关。脚本挂在哪个事件由文件里的 meta.hook 决定，这里只记启用/暂停。
  database.exec(`
    CREATE TABLE IF NOT EXISTS script_hook_settings (
      script_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1
    )
  `)

  // 每个脚本自己的日志留存条数。没写过就用默认 1000。
  database.exec(`
    CREATE TABLE IF NOT EXISTS script_log_settings (
      script_id TEXT PRIMARY KEY,
      log_limit INTEGER NOT NULL DEFAULT 1000
    )
  `)

  initAiSchema(database)
  initStorageSchema(database)

  // 初始化默认设置
  // 本地导入视频表（独立播放器与 AI 分析，不混入创作者/作品库）
  database.exec(`
    CREATE TABLE IF NOT EXISTS local_videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_path TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      cover_path TEXT NOT NULL DEFAULT '',
      file_size INTEGER DEFAULT 0,
      duration REAL DEFAULT 0,
      width INTEGER DEFAULT 0,
      height INTEGER DEFAULT 0,
      rating TEXT DEFAULT '',
      analysis_status TEXT DEFAULT 'idle',
      analysis_error TEXT,
      analysis_model TEXT,
      analysis_summary TEXT,
      analysis_content TEXT,
      analysis_category TEXT,
      analysis_scene TEXT,
      analysis_content_level INTEGER,
      analysis_tags TEXT,
      analysis_chapters TEXT,
      analysis_transcript TEXT,
      analyzed_at INTEGER,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_local_videos_rating ON local_videos(rating)`)
  ensureColumn(database, 'local_videos', 'file_hash', "TEXT DEFAULT ''")
  ensureColumn(database, 'local_videos', 'file_missing', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'local_videos', 'manual_tags', "TEXT DEFAULT '[]'")
  ensureColumn(database, 'local_videos', 'remark', "TEXT DEFAULT ''")
  ensureColumn(database, 'local_videos', 'last_position', 'REAL DEFAULT 0')
  ensureColumn(database, 'local_videos', 'video_codec', "TEXT DEFAULT ''")
  ensureColumn(database, 'local_videos', 'audio_codec', "TEXT DEFAULT ''")
  ensureColumn(database, 'local_videos', 'pix_fmt', "TEXT DEFAULT ''")
  ensureColumn(database, 'local_videos', 'play_count', 'INTEGER DEFAULT 0')
  ensureColumn(database, 'local_videos', 'last_played_at', 'INTEGER DEFAULT 0')
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_local_videos_size_hash ON local_videos(file_size, file_hash)`
  )
  database.exec(`CREATE INDEX IF NOT EXISTS idx_local_videos_folder ON local_videos(folder)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_local_videos_created_at ON local_videos(created_at DESC)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_local_videos_file_size ON local_videos(file_size DESC)`)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_local_videos_analysis_status ON local_videos(analysis_status)`)

  // 跨库虚拟播单表（不挪动磁盘文件，支持同时收录抖音作品与本地视频）
  database.exec(`
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS playlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playlist_id INTEGER NOT NULL,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER DEFAULT (strftime('%s', 'now')),
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
      UNIQUE(playlist_id, item_type, item_id)
    )
  `)
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_playlist_items_playlist ON playlist_items(playlist_id, sort_order)`
  )
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_playlist_items_ref ON playlist_items(item_type, item_id)`
  )

  // 播放器时间点书签（同时支持抖音视频与本地视频）
  database.exec(`
    CREATE TABLE IF NOT EXISTS media_bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      time_sec REAL NOT NULL DEFAULT 0,
      label TEXT NOT NULL DEFAULT '',
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `)
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_media_bookmarks_ref ON media_bookmarks(item_type, item_id, time_sec)`
  )

  const defaultSettings = [
    { key: 'douyin_cookie', value: '' },
    { key: 'bilibili_cookie', value: '' },
    { key: 'kuaishou_cookie', value: '' },
    { key: 'download_path', value: '' },
    { key: 'max_download_count', value: '50' },
    // 下载数量限制的算法，见 services/download/limit-mode.ts
    { key: 'download_limit_mode', value: 'latest' },
    // 定时同步排队：同时几个、每个之间隔多少秒（带 ±50% 抖动）
    { key: 'schedule_sync_concurrency', value: '1' },
    { key: 'schedule_sync_gap_seconds', value: '15' },
    { key: 'web_server_port', value: '38595' },
    // 网络管理端：内置服务默认关闭，节点也默认不注册
    { key: 'panel_embed_enabled', value: 'false' },
    { key: 'panel_embed_port', value: '38600' },
    { key: 'panel_embed_lan', value: 'false' },
    { key: 'panel_admin_token', value: '' },
    { key: 'panel_node_enabled', value: 'false' },
    { key: 'panel_node_url', value: '' },
    { key: 'panel_node_api_key', value: '' },
    { key: 'panel_node_name', value: '' },
    // 分析相关设置（提供方 / 模型在 ai_providers 表里）
    { key: 'analysis_concurrency', value: String(ANALYSIS_DEFAULTS.concurrency) },
    { key: 'analysis_rpm', value: String(ANALYSIS_DEFAULTS.rpm) },
    { key: 'analysis_frames_short', value: String(ANALYSIS_DEFAULTS.framesShort) },
    { key: 'analysis_frames_per_segment', value: String(ANALYSIS_DEFAULTS.framesPerSegment) },
    { key: 'analysis_segment_seconds', value: String(ANALYSIS_DEFAULTS.segmentSeconds) },
    { key: 'analysis_max_minutes', value: String(ANALYSIS_DEFAULTS.maxMinutes) },
    { key: 'analysis_skip_over_minutes', value: String(ANALYSIS_DEFAULTS.skipOverMinutes) },
    { key: 'analysis_mosaic', value: ANALYSIS_DEFAULTS.mosaic },
    { key: 'analysis_transcribe', value: ANALYSIS_DEFAULTS.transcribe ? 'true' : 'false' },
    { key: 'analysis_asr_rpm', value: String(ANALYSIS_DEFAULTS.asrRpm) },
    { key: 'analysis_prompt', value: ANALYSIS_DEFAULTS.prompt },
    { key: 'analysis_tag_mode', value: ANALYSIS_DEFAULTS.tagMode },
    { key: 'analysis_auto', value: ANALYSIS_DEFAULTS.autoAnalyze ? 'true' : 'false' },
    // 收藏同步（Surge 拦截收藏 → 暂存服务 → 定时拉取添加用户）
    { key: 'collect_sync_enabled', value: 'false' },
    { key: 'collect_sync_base_url', value: 'https://dymserver.everless.app' },
    { key: 'collect_sync_token', value: '' },
    { key: 'collect_sync_cron', value: '*/30 * * * *' },
    // 直播录制
    { key: 'live_output_path', value: '' },
    { key: 'live_max_duration', value: '0' },
    // 视频帧作为封面（不下载抖音原封面）
    { key: 'use_video_frame_cover', value: 'false' },
    { key: 'video_cover_frame_seconds', value: '1' },
    // 创作者同步仅拉取本地最新已下载作品之后的新发布作品
    { key: 'sync_only_after_latest', value: 'false' },
    // 局域网 Web 访问 PIN 密码（留空表示不启用密码保护）
    { key: 'web_access_pin', value: '' },
    // 播放器原画截图默认保存目录（留空则默认存入系统「图片/dYm-Screenshots」）
    { key: 'screenshot_dir', value: '' }
  ]

  const insertStmt = database.prepare(`
    INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)
  `)

  for (const setting of defaultSettings) {
    insertStmt.run(setting.key, setting.value)
  }
}
