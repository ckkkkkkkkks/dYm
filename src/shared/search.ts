export interface GlobalSearchCreatorHit {
  id: number
  sec_uid: string
  nickname: string
  remark: string
  rating: string
  downloaded_count: number
}

export interface GlobalSearchPostHit {
  id: number
  aweme_id: string
  sec_uid: string
  nickname: string
  desc: string
  aweme_type: number
  rating: string
  folder_name: string
}

export interface GlobalSearchLocalHit {
  id: number
  title: string
  folder: string
  rating: string
  duration: number
  file_missing: boolean
}

export interface GlobalSearchPlaylistHit {
  id: number
  name: string
  description: string
  item_count: number
}

export interface GlobalSearchTagHit {
  name: string
  count: number
}

export interface GlobalSearchResult {
  creators: GlobalSearchCreatorHit[]
  posts: GlobalSearchPostHit[]
  localVideos: GlobalSearchLocalHit[]
  playlists: GlobalSearchPlaylistHit[]
  tags: GlobalSearchTagHit[]
}
