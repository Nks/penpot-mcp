/**
 * rpc-client.ts
 *
 * Client for Penpot's RPC API (metadata + content mutation) — no browser,
 * no Penpot plugin session. Base URL is passed in, not hardcoded, so this
 * client works against any Penpot instance (self-hosted or design.penpot.app).
 *
 * Auth: a Penpot access token (never logged, never echoed).
 */

import { encodeMap, uuid, type TransitValue } from './transit.js'

export class PenpotRpcError extends Error {
  constructor(
    public readonly method: string,
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`${method} failed: HTTP ${status}${describeErrorBody(body)}`)
  }
}

/** Penpot's own account of a failed call (`code`, `hint`, the start of a schema `explain`), for the error message. */
function describeErrorBody(body: unknown): string {
  if (typeof body === 'string') return body ? ` — ${body.slice(0, 300)}` : ''
  if (!body || typeof body !== 'object') return ''
  const { code, hint, explain } = body as { code?: unknown; hint?: unknown; explain?: unknown }
  const parts = [code, hint, typeof explain === 'string' ? explain.slice(0, 600) : undefined].filter(
    (part) => typeof part === 'string' && part !== '',
  )
  return parts.length > 0 ? ` — ${parts.join(': ')}` : ''
}

/**
 * Thrown by `updateFile` when Penpot reports that changes from another session
 * landed before ours (i.e. `lagged` in the `update-file` response holds a change-set
 * with a session id other than our own).
 *
 * The write DID succeed — Penpot applied our changes on top of the lagged ones —
 * but the resulting file state may not be what was intended. The caller should
 * re-fetch the file (`penpot_get_file_snapshot`) and verify the current state
 * before making further edits.
 *
 * `result` contains the `update-file` response (including the new `revn`) so
 * callers that can tolerate concurrent edits may inspect it rather than treating
 * this as a hard failure.
 */
export class PenpotStaleWriteError extends Error {
  constructor(
    public readonly laggedCount: number,
    public readonly result: UpdateFileResult,
  ) {
    super(
      `Stale write detected: ${laggedCount} concurrent change-set(s) from another session ` +
        `were applied before yours (new revn: ${result.revn}). ` +
        `Your changes were applied on top — re-fetch the file with penpot_get_file_snapshot ` +
        `and verify the current state before making further edits.`,
    )
  }
}

export class PenpotRpcClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async call(
    method: string,
    httpMethod: 'GET' | 'POST',
    params: Record<string, unknown>,
    /** A ready-made transit+json body to POST instead of `params` as JSON. */
    transitBody?: string,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: `Token ${this.token}`,
      Accept: 'application/json',
    }

    let url = `${this.baseUrl}/api/rpc/command/${method}`
    let body: string | undefined

    if (httpMethod === 'GET') {
      const qs = new URLSearchParams(params as Record<string, string>).toString()
      if (qs) url += `?${qs}`
    } else {
      headers['Content-Type'] = transitBody === undefined ? 'application/json' : 'application/transit+json'
      body = transitBody ?? JSON.stringify(params)
    }

    const res = await fetch(url, { method: httpMethod, headers, body })

    if (res.status === 204) return null

    const text = await res.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new PenpotRpcError(method, res.status, parsed)
    }

    return parsed
  }

  // --- Teams / Projects / Files metadata ---

  getTeams(): Promise<unknown> {
    return this.call('get-teams', 'GET', {})
  }

  getTeamFontVariants(teamId: string): Promise<FontVariant[]> {
    return this.call('get-font-variants', 'GET', { 'team-id': teamId }) as Promise<FontVariant[]>
  }

  /**
   * Downloads the binary bytes for a font variant (by its UUID). The Penpot
   * `download-font` command redirects to the storage asset URI; `fetch` follows
   * the redirect automatically. If the endpoint instead returns JSON with a `uri`
   * field (older or differently configured instances), the URI is fetched with
   * the same auth token.
   */
  async downloadFontVariantBytes(variantId: string): Promise<Buffer> {
    const url = `${this.baseUrl}/api/rpc/command/download-font?id=${encodeURIComponent(variantId)}`
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Token ${this.token}` },
      redirect: 'follow',
    })
    if (!res.ok) {
      throw new Error(`Font variant download failed: HTTP ${res.status}`)
    }
    const contentType = res.headers.get('content-type') ?? ''
    if (contentType.includes('json') || contentType.includes('transit')) {
      // Endpoint returned JSON/transit with { uri } — fetch the actual asset URI.
      const body = (await res.json()) as { uri?: string }
      if (!body.uri) throw new Error('Font variant download: unexpected response format (no uri field)')
      const fontRes = await fetch(body.uri, {
        headers: { Authorization: `Token ${this.token}` },
      })
      if (!fontRes.ok) throw new Error(`Font asset fetch failed: HTTP ${fontRes.status}`)
      return Buffer.from(await fontRes.arrayBuffer())
    }
    // Redirect was followed → response body is the raw font bytes.
    return Buffer.from(await res.arrayBuffer())
  }

  getProjects(teamId: string): Promise<unknown> {
    return this.call('get-projects', 'GET', { 'team-id': teamId })
  }

  getProjectFiles(projectId: string): Promise<unknown> {
    return this.call('get-project-files', 'GET', { 'project-id': projectId })
  }

  createProject(teamId: string, name: string): Promise<unknown> {
    return this.call('create-project', 'POST', { 'team-id': teamId, name })
  }

  renameProject(id: string, name: string): Promise<unknown> {
    return this.call('rename-project', 'POST', { id, name })
  }

  async deleteProject(id: string): Promise<{ deleted: string }> {
    await this.call('delete-project', 'POST', { id })
    return { deleted: id }
  }

  createFile(projectId: string, name: string): Promise<unknown> {
    return this.call('create-file', 'POST', { 'project-id': projectId, name })
  }

  renameFile(id: string, name: string): Promise<unknown> {
    return this.call('rename-file', 'POST', { id, name })
  }

  async deleteFile(id: string): Promise<{ deleted: string }> {
    await this.call('delete-file', 'POST', { id })
    return { deleted: id }
  }

  // --- File content ---

  async getFile(fileId: string): Promise<FileSummary> {
    return (await this.call('get-file', 'GET', { id: fileId })) as FileSummary
  }

  /**
   * Returns metadata for all library files (direct and transitive) linked to
   * `fileId`. Does NOT include the library file's shape/component data — call
   * `getFile(entry.id)` for each entry to retrieve components and page objects.
   */
  async getFileLibraries(fileId: string): Promise<FileLibraryEntry[]> {
    return (await this.call('get-file-libraries', 'GET', { 'file-id': fileId })) as FileLibraryEntry[]
  }

  async updateFile(
    fileId: string,
    revn: number,
    vern: number,
    changes: Change[],
    sessionId: string = crypto.randomUUID(),
  ): Promise<UpdateFileResult> {
    const result = (await this.call('update-file', 'POST', {
      id: fileId,
      'session-id': sessionId,
      revn,
      vern,
      changes,
    })) as UpdateFileResult
    return this.checkConcurrentWrites(result, sessionId)
  }

  /**
   * `update-file` for Penpot's own structural changes (`mov-objects`, `reorder-children`), sent as
   * transit+json. Penpot types their shape-id lists as `any`, so over JSON the ids arrive as plain
   * strings, match no shape, and the change is accepted and silently does nothing (verified live);
   * transit carries them as real UUIDs. Build the changes with `movObjects`/`reorderChildrenChange`
   * in shape-builders.ts. A tool that also sends a JSON `updateFile` for the same edit passes the
   * same `sessionId` to both, so the first write isn't mistaken for someone else's.
   */
  async updateFileTransit(
    fileId: string,
    revn: number,
    vern: number,
    changes: TransitValue[],
    sessionId: string = crypto.randomUUID(),
  ): Promise<UpdateFileResult> {
    const body = encodeMap({ id: uuid(fileId), 'session-id': uuid(sessionId), revn, vern, changes })
    const result = (await this.call('update-file', 'POST', {}, body)) as UpdateFileResult
    return this.checkConcurrentWrites(result, sessionId)
  }

  private checkConcurrentWrites(result: UpdateFileResult, sessionId: string): UpdateFileResult {
    // `lagged` is every change-set stored after the revn we sent, the one this call just wrote
    // included (Penpot's files_update.clj: "Every change stored after the incoming revision,
    // this one included"), so only entries from another session mean a concurrent edit.
    const concurrent = (result.lagged ?? []).filter((entry) => entry.sessionId !== sessionId)
    if (concurrent.length > 0) {
      throw new PenpotStaleWriteError(concurrent.length, result)
    }
    return result
  }

  // --- Media uploads ---

  /**
   * Uploads binary content (a Buffer) as a media object attached to `fileId`.
   * Sends `upload-file-media-object` via multipart/form-data — the only Penpot
   * RPC endpoint that accepts a binary payload rather than JSON.
   *
   * Returns the created `MediaObject` whose `id` can be used as `mediaId` in an
   * `image` shape's `metadata` field.
   */
  async uploadFileMediaObject(
    fileId: string,
    name: string,
    content: Buffer,
    mtype: string,
    isLocal = true,
  ): Promise<MediaObject> {
    const url = `${this.baseUrl}/api/rpc/command/upload-file-media-object`
    const ext = mtype.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'bin'
    const formData = new FormData()
    formData.append('file-id', fileId)
    formData.append('is-local', String(isLocal))
    formData.append('name', name)
    // Not `content.buffer`: a small Buffer is a view into Node's shared allocation pool, so its
    // underlying ArrayBuffer is the whole pool and the upload would be other data entirely.
    formData.append('content', new Blob([new Uint8Array(content)], { type: mtype }), `${name}.${ext}`)

    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Token ${this.token}`, Accept: 'application/json' },
      body: formData,
    })

    const text = await res.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new PenpotRpcError('upload-file-media-object', res.status, parsed)
    }

    return parsed as MediaObject
  }

  /**
   * Creates a media object in `fileId` by having Penpot's server download the
   * image from `imageUrl` (POST `create-file-media-object-from-url`). Prefer
   * this over `uploadFileMediaObject` when you already have an HTTPS URL, so the
   * MCP server doesn't need to buffer the image bytes itself.
   */
  createFileMediaObjectFromUrl(
    fileId: string,
    imageUrl: string,
    name?: string,
    isLocal = true,
  ): Promise<MediaObject> {
    const params: Record<string, unknown> = { 'file-id': fileId, 'is-local': isLocal, url: imageUrl }
    if (name) params['name'] = name
    return this.call('create-file-media-object-from-url', 'POST', params) as Promise<MediaObject>
  }

  // --- Comments ---

  getCommentThreads(fileId: string): Promise<CommentThread[]> {
    return this.call('get-comment-threads', 'GET', { 'file-id': fileId }) as Promise<CommentThread[]>
  }

  getCommentThread(fileId: string, threadId: string): Promise<CommentThread> {
    return this.call('get-comment-thread', 'GET', { 'file-id': fileId, id: threadId }) as Promise<CommentThread>
  }

  createCommentThread(
    fileId: string,
    pageId: string,
    position: { x: number; y: number },
    content: string,
    frameId?: string,
  ): Promise<CommentThread> {
    const params: Record<string, unknown> = {
      'file-id': fileId,
      'page-id': pageId,
      position,
      content,
    }
    if (frameId) params['frame-id'] = frameId
    return this.call('create-comment-thread', 'POST', params) as Promise<CommentThread>
  }

  async updateCommentThread(threadId: string, isResolved: boolean): Promise<{ updated: string; isResolved: boolean }> {
    await this.call('update-comment-thread', 'POST', { id: threadId, 'is-resolved': isResolved })
    return { updated: threadId, isResolved }
  }

  async deleteCommentThread(threadId: string): Promise<{ deleted: string }> {
    await this.call('delete-comment-thread', 'POST', { id: threadId })
    return { deleted: threadId }
  }

  getComments(threadId: string): Promise<Comment[]> {
    return this.call('get-comments', 'GET', { 'thread-id': threadId }) as Promise<Comment[]>
  }

  createComment(threadId: string, content: string): Promise<Comment> {
    return this.call('create-comment', 'POST', { 'thread-id': threadId, content }) as Promise<Comment>
  }

  async updateComment(commentId: string, content: string): Promise<{ updated: string }> {
    await this.call('update-comment', 'POST', { id: commentId, content })
    return { updated: commentId }
  }

  async deleteComment(commentId: string): Promise<{ deleted: string }> {
    await this.call('delete-comment', 'POST', { id: commentId })
    return { deleted: commentId }
  }

  // --- File snapshots (version history) ---

  listFileSnapshots(fileId: string): Promise<FileSnapshot[]> {
    return this.call('get-file-snapshots', 'GET', { 'file-id': fileId }) as Promise<FileSnapshot[]>
  }

  getFileSnapshotData(fileId: string, snapshotId: string): Promise<unknown> {
    return this.call('get-file-snapshot', 'GET', { 'file-id': fileId, id: snapshotId })
  }

  createFileSnapshot(fileId: string, label?: string): Promise<FileSnapshot> {
    const params: Record<string, unknown> = { 'file-id': fileId }
    if (label !== undefined) params['label'] = label
    return this.call('create-file-snapshot', 'POST', params) as Promise<FileSnapshot>
  }

  async restoreFileSnapshot(fileId: string, snapshotId: string): Promise<{ restored: string }> {
    await this.call('restore-file-snapshot', 'POST', { 'file-id': fileId, id: snapshotId })
    return { restored: snapshotId }
  }

  async renameFileSnapshot(snapshotId: string, label: string): Promise<{ updated: string }> {
    await this.call('update-file-snapshot', 'POST', { id: snapshotId, label })
    return { updated: snapshotId }
  }

  async deleteFileSnapshot(snapshotId: string): Promise<{ deleted: string }> {
    await this.call('delete-file-snapshot', 'POST', { id: snapshotId })
    return { deleted: snapshotId }
  }

  async lockFileSnapshot(snapshotId: string): Promise<{ locked: string }> {
    await this.call('lock-file-snapshot', 'POST', { id: snapshotId })
    return { locked: snapshotId }
  }

  async unlockFileSnapshot(snapshotId: string): Promise<{ unlocked: string }> {
    await this.call('unlock-file-snapshot', 'POST', { id: snapshotId })
    return { unlocked: snapshotId }
  }
}

/**
 * A Penpot file media object — the server-side record created by
 * `upload-file-media-object` or `create-file-media-object-from-url`.
 * Use its `id` as the `mediaId` when building an `image` shape.
 */
export type MediaObject = {
  id: string
  name: string
  width: number
  height: number
  mtype: string
  isLocal: boolean
}

export type FileComponent = {
  id: string
  name: string
  path: string
  mainInstanceId: string
  mainInstancePage: string
  variantId?: string
  variantProperties?: Array<{ name: string; value: string }>
}

/**
 * Metadata about a file that is linked as a shared library to another file.
 * Returned by `get-file-libraries`; does NOT include the file's shape/component
 * data — call `getFile(id)` to get the full data for a specific library.
 */
export type FileLibraryEntry = {
  id: string
  name: string
  revn: number
  vern: number
  isShared: boolean
  /** True when this library is a transitive dependency (not directly linked). */
  isIndirect: boolean
}

export type FontVariant = {
  id: string
  teamId: string
  fontId: string
  fontFamily: string
  fontWeight: number
  fontStyle: string
  ttfFileId: string | null
  otfFileId: string | null
  woff1FileId: string | null
  woff2FileId: string | null
}

export type FileSummary = {
  id: string
  revn: number
  vern: number
  name: string
  data: {
    pages: string[]
    /** `flows`: the page's prototype flows by id (see tools/prototype.ts). */
    pagesIndex: Record<string, { id: string; name: string; objects: Record<string, unknown>; flows?: Record<string, FileFlow> }>
    components?: Record<string, FileComponent>
    /** The file's text styles (Penpot calls them typographies), by id. */
    typographies?: Record<string, FileTypography>
    /** The file's own design-token library and which of its themes are active (see tools/tokens.ts). */
    tokensLib?: unknown
    tokensStatus?: { activeThemeIds?: string[] }
  }
}

/** A prototype flow as `get-file` returns it: a named board the viewer starts playing from. */
export type FileFlow = { id: string; name: string; startingFrame: string }

/** A text style as `get-file` returns it: a name plus the font values a text using it carries. */
export type FileTypography = {
  id: string
  name: string
  path?: string | null
  fontId: string
  fontFamily: string
  fontVariantId: string
  fontSize: string
  fontWeight: string
  fontStyle: string
  lineHeight: string
  letterSpacing: string
  textTransform: string
}

export type Change = Record<string, unknown>

export type UpdateFileResult = {
  revn: number
  lagged: Array<{ id: string; revn: number; fileId: string; sessionId: string; changes: Change[] }>
}

/**
 * A Penpot comment thread — a pinned annotation on a canvas position.
 * Returned by `get-comment-threads` and `create-comment-thread`.
 */
export type CommentThread = {
  id: string
  pageId: string
  fileId: string
  projectId: string
  ownerId: string
  ownerFullname?: string
  ownerEmail?: string
  pageName?: string
  fileName: string
  seqn: number
  content: string
  participants: string[]
  createdAt: string
  modifiedAt: string
  position: { x: number; y: number }
  countUnreadComments?: number
  countComments?: number
  isResolved?: boolean
  frameId?: string
}

/**
 * A single reply comment within a `CommentThread`.
 * Returned by `get-comments` and `create-comment`.
 */
export type Comment = {
  id: string
  threadId: string
  fileId: string
  ownerId: string
  ownerFullname?: string
  ownerEmail?: string
  createdAt: string
  modifiedAt: string
  content: string
}

/**
 * A Penpot file snapshot (named version).
 * Returned by `get-file-snapshots` and `create-file-snapshot`.
 *
 * `createdBy` is `"user"` for snapshots created explicitly via the UI or API,
 * or `"system"` for automatic backups Penpot creates before a restore operation.
 * `lockedBy` is the profile UUID of the user who locked it (or absent if unlocked).
 * Only user-created snapshots (`createdBy === "user"`) can be renamed, deleted, or locked.
 */
export type FileSnapshot = {
  id: string
  fileId: string
  label: string
  revn: number
  version: number
  createdAt: string
  modifiedAt: string
  createdBy: 'user' | 'system' | 'admin'
  profileId?: string
  lockedBy?: string
  deletedAt?: string
}
