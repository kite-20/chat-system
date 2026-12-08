import { request, type Conversation } from './chat'

export interface Person { id: string; username: string; nickname: string }
export interface SearchResult extends Person { relationship: 'NONE' | 'FRIEND' | 'OUTGOING' | 'INCOMING' }
export interface FriendRequest {
  id: string
  senderId: string
  senderUsername: string
  senderNickname: string
  receiverId: string
  receiverUsername: string
  receiverNickname: string
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED'
  createdAt: string
  decidedAt: string | null
}
export const listFriends = () => request<Person[]>('friends')
export const listFriendRequests = () => request<FriendRequest[]>('friend-requests')
export const searchUsers = (q: string) => request<SearchResult[]>(`users/search?q=${encodeURIComponent(q)}`)
export const applyFriend = (targetUserId: string, clientRequestId: string) =>
  request<FriendRequest>('friend-requests', { method: 'POST', body: JSON.stringify({ targetUserId, clientRequestId }) })
export const respondFriend = (id: string, decision: 'accept' | 'reject') =>
  request<FriendRequest>(`friend-requests/${encodeURIComponent(id)}/${decision}`, { method: 'POST' })
export const openDirect = (id: string) => request<Conversation>(`friends/${encodeURIComponent(id)}/conversation`, { method: 'POST' })
