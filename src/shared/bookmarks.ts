export type MediaBookmarkItemType = 'post' | 'local'

export interface MediaBookmark {
  id: number
  item_type: MediaBookmarkItemType
  item_id: number
  time_sec: number
  label: string
  created_at: number
}
