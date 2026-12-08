import { request, type Conversation } from './chat'
export interface GroupMember { id: string; username: string; nickname: string; role: 'OWNER' | 'MEMBER'; joinedSeq: string }
export interface GroupDetail { id: string; name: string; ownerId: string; members: GroupMember[] }
export interface CreateGroup { name: string; memberIds: string[]; clientRequestId: string }
export const createGroup = (body: CreateGroup) => request<Conversation>('groups', { method: 'POST', body: JSON.stringify(body) })
export const groupDetail = (id: string) => request<GroupDetail>(`groups/${encodeURIComponent(id)}`)
export const inviteMember = (id: string, userId: string) => request<GroupDetail>(`groups/${encodeURIComponent(id)}/members`, { method: 'POST', body: JSON.stringify({ userId }) })
export const removeMember = (id: string, userId: string) => request<void>(`groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' })
export const leaveGroup = (id: string) => request<void>(`groups/${encodeURIComponent(id)}/leave`, { method: 'POST' })
export const dissolveGroup = (id: string) => request<void>(`groups/${encodeURIComponent(id)}/dissolve`, { method: 'POST' })
