export type PlaylistItemType = 'post' | 'local'

export interface PlaylistSummary {
  id: number
  name: string
  description: string
  item_count: number
  post_count: number
  local_count: number
  created_at: number
  updated_at: number
}

export interface PlaylistItemRef {
  itemType: PlaylistItemType
  itemId: number
}

export interface PlaylistItemEntry {
  id: number
  playlist_id: number
  item_type: PlaylistItemType
  item_id: number
  sort_order: number
  added_at: number
  /** 基础展示字段，跨抖音/本地统一展示 */
  title: string
  subtitle: string
  rating: string
  duration: number
  aweme_type?: number
  sec_uid?: string
  folder_name?: string
  cover_url_path?: string
  file_url_path?: string
  missing: boolean
}
