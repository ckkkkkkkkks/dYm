import { ipcMain } from 'electron'
import {
  addItemsToPlaylist,
  createPlaylist,
  deletePlaylist,
  getPlaylistById,
  getPlaylistsForItem,
  listPlaylistItemRows,
  listPlaylists,
  mapRawPlaylistRow,
  removeItemsFromPlaylist,
  reorderPlaylistItems,
  updatePlaylist
} from '../database'
import { findCoverFile, toUrlPath } from '../services/media'
import type { PlaylistItemRef, PlaylistItemType } from '../../shared/playlists'

export function registerPlaylistsIpc(): void {
  ipcMain.handle('playlists:list', () => listPlaylists())
  ipcMain.handle('playlists:get', (_event, id: number) => getPlaylistById(id))
  ipcMain.handle('playlists:create', (_event, name: string, description?: string) =>
    createPlaylist(name, description ?? '')
  )
  ipcMain.handle(
    'playlists:update',
    (_event, id: number, patch: { name?: string; description?: string }) => updatePlaylist(id, patch)
  )
  ipcMain.handle('playlists:delete', (_event, id: number) => deletePlaylist(id))
  ipcMain.handle('playlists:getItems', (_event, playlistId: number) => {
    const rows = listPlaylistItemRows(playlistId)
    return rows.map((row) => mapRawPlaylistRow(row, toUrlPath, findCoverFile))
  })
  ipcMain.handle('playlists:addItems', (_event, playlistId: number, items: PlaylistItemRef[]) =>
    addItemsToPlaylist(playlistId, Array.isArray(items) ? items : [])
  )
  ipcMain.handle('playlists:removeItems', (_event, playlistId: number, entryIds: number[]) =>
    removeItemsFromPlaylist(playlistId, Array.isArray(entryIds) ? entryIds : [])
  )
  ipcMain.handle('playlists:reorder', (_event, playlistId: number, orderedEntryIds: number[]) =>
    reorderPlaylistItems(playlistId, Array.isArray(orderedEntryIds) ? orderedEntryIds : [])
  )
  ipcMain.handle(
    'playlists:getForItem',
    (_event, itemType: PlaylistItemType, itemId: number) => getPlaylistsForItem(itemType, itemId)
  )
}
