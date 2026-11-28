# Implementation notes

What was built, in the order it was built, with the details of Penpot's wire
format found on the way. One entry for each feature or fix.

"See above" in an entry points to the [README](../README.md). File names
are those under `src/` and `test/`.

Record new work here: add an entry in the same style, or add a correction
to the entry it corrects.

- [x] `penpot_update_shapes` — edit an existing shape's geometry/fill/stroke/
      text in place. (Done — see above.)
- [x] `penpot_delete_shapes` — wraps `del-obj`. (Done — see above.)
- [x] `penpot_get_shape` — look up one shape (or a small subtree) by id,
      instead of pulling the whole page via `penpot_get_file_snapshot` and
      parsing a potentially large JSON blob client-side to find it. (Done —
      see above.)
- [x] `penpot_measure_text` — text `width`/`height` in `penpot_add_shapes`
      are just numbers the caller has to guess; Penpot only knows real
      rendered bounds after layout. (Done — see above. Measures against a
      real fetched Google Font via opentype.js rather than an approximation;
      see the "Text measurement" note below and `font-metrics.ts` for why it
      sums per-glyph advances instead of using opentype.js's built-in
      `getAdvanceWidth`.)
- [x] `penpot_clone_shapes` — plain-shape duplication (not the
      component-instance path already covered by
      `penpot_add_component_instance`). (Done — see above.)
- [x] `penpot_reorder_shapes` — bring-to-front/send-to-back/forward/backward/
      before/after, by id. (Done — see above. Note: does *not* wrap
      `reorder-children` as originally planned — that RPC change type was
      never actually verified live. Instead it round-trips the parent shape
      through `add-obj` with a recomputed `shapes` array, the same mechanism
      `penpot_update_shapes` already uses; `reorder-children` may still work
      but wasn't worth the extra risk once the `add-obj` approach was
      confirmed live. Correction: that approach breaks for top-level shapes
      and is gone — see "Structural edits use Penpot's own changes" below. One live-only pitfall found along the way: fields like
      `transformInverse`/`hideFillOnExport` on the object returned by
      `get-file` are real required fields, not stale camelCase duplicates —
      they must be renamed to their kebab-case form when round-tripped, not
      dropped, or `update-file` rejects the change with a malli validation
      error on `transform-inverse`.)
- [x] `penpot_list_components` — enumerate a file's existing components,
      instead of requiring the caller to have created them itself in the
      same session or parse the snapshot's `components` map by hand. (Done —
      see above.)
- [x] `penpot_find_shapes` — predicate/name-based search over a page
      (mirrors the plugin API's `findShapes`), instead of the caller
      walking the tree itself for "every text shape" or "the shape named X."
      (Done — see above.)
- [x] `penpot_batch` — apply an ordered list of create/update/delete/reorder
      ops as a single `update-file` change-set. (Done — see above. Ops are
      applied against an in-memory shadow of the page's shapes, mutated as
      each op is processed, so a later op sees the effect of every earlier
      op in the same call — mirroring how `update-file` applies its
      `changes` array sequentially server-side. This is also what lets a
      `create` op's caller-chosen `id` be referenced by a later op's
      `parentId`/`frameId`, or be the target of a later `update`/`delete`/
      `reorder`, without an extra RPC round trip in between.)
- [x] `penpot_checkpoint` / `penpot_restore_checkpoint` /
      `penpot_discard_checkpoint` — snapshot shapes before a risky multi-step
      edit, and restore them after. (Done — see above. Penpot's RPC has no
      "revert to revn X" primitive, so restore works by diffing current state
      against the snapshot and replaying corrective `add-obj`/`del-obj` changes
      as a single `update-file` call, reusing the same camelCase-in/kebab-case-out
      normalization already verified live for `penpot_update_shapes`/
      `penpot_reorder_shapes` — see `restoreShapeAsAddObj` in `shape-builders.ts`.
      Snapshots are held in the MCP server's own memory, not written to the Penpot
      file or disk, so a checkpoint doesn't survive a server restart.
      `penpot_checkpoint` now accepts an optional `pageId`: supply it to scope the
      snapshot to a single page; omit it for a whole-file checkpoint that covers
      every page. Restore applies all pages' corrective changes in one `update-file`
      call, so a multi-step edit that touched multiple pages is fully undone in a
      single round trip.)
- [x] `penpot_align_shapes` / `penpot_distribute_shapes` — the one-click
      align-left/center/distribute-evenly actions Penpot's own UI has, that
      this package doesn't. Without them, an agent has to compute pixel
      positions itself from `penpot_get_shape` results — exactly the kind
      of arithmetic LLMs get wrong. (Done — see above. Both operate on each
      shape's visible bounding box (around its corner `points`), so rotated
      shapes line up by what's rendered; align never moves the group as a
      whole (its reference line comes from the shapes' own extent) and
      distribute leaves the two endpoints fixed. Aligning/distributing a
      frame or group moves its whole descendant subtree by the same delta —
      a container's children have absolute positions, so shifting only the
      container's own x/y would leave them behind. Reuses the same
      camelCase-in/kebab-case-out `add-obj` update path already verified live
      for `penpot_update_shapes`, applied as a single `update-file`
      change-set.)
- [x] Token file support for spacing/radii/shadows, not just `colors` and
      `fonts`. (Done — see above/Token file schema. Added a `shadows` wire
      field to `rect`/`frame`/`text` that didn't exist at all before this —
      verified live against a real instance's `add-obj`/`get-file`: the
      field is `shadows` (array, back-to-front like `fills`/`strokes`),
      `style` is `"drop-shadow"` | `"inner-shadow"` (not `shadowType` as the
      Penpot plugin API's `Shadow` type would suggest), offsets are
      kebab-case `offset-x`/`offset-y` on write and camelCase `offsetX`/
      `offsetY` on read back, and `color` is a nested `{ color, opacity }`
      object rather than flattened `shadow-color`/`shadow-opacity` keys —
      see the comment on `Shadow` in `shape-builders.ts`. Every numeric
      field that previously took a raw number (layout `rowGap`/`columnGap`/
      `padding`, `layoutItem` margins/min/max sizes, corner radii `r1`-`r4`)
      now accepts a `{ token: "name" }` reference resolved against the token
      file's new `spacing`/`radii` tables, resolved in `content.ts` before
      reaching `shape-builders.ts` — which stays token-agnostic by design,
      same seam `resolveColor` already used for fills/strokes.)
- [x] Path/ellipse shapes and boolean ops (union/subtract/intersect) in
      `penpot_add_shapes`. (Done — `circle` is an ellipse bounded by x/y/width/height;
      `path` accepts an array of `{ command, params }` segments and derives its bounding
      box automatically from tight cubic-Bézier extrema; `bool` wraps children shapes
      (added with `parentId` = the bool's id, same pattern as frames) with a `boolType`
      of `union`, `difference`, `intersection`, or `exclusion` — the visual result path
      is computed by Penpot's editor when the file is opened, since the boolean geometry
      engine lives in Penpot's browser-side WASM module rather than on the server.)
- [x] Widen `penpot_update_shapes` to cover path/group/circle/svg-raw/image/bool
      (and any other shape type). (Done — `circle` and `bool` round-trip through their
      dedicated builders (preserving `bool-type` and `shapes`); `path` rebuilds geometry
      from the existing path content unless a new `content` array is supplied in the patch
      (x/y/width/height are always derived from content and cannot be set independently);
      `group` rebuilds geometry and `shapes` without touching children; image/svg-raw and
      any other type get a generic geometry-only rebuild, with all type-specific fields
      carried forward from `existing` via the `{ ...existing, ...obj }` merge. Also added
      `layout` (frame shapes only) and `layoutItem` (any shape) to the patch schema so
      auto-layout can be set or replaced after creation — same schema as `penpot_add_shapes`.
      A new `boolType` patch field replaces a bool's operation type in place. `computeShapeGeometry`
      and `group` are now exported from `shape-builders.ts` and `expandTranslateChanges` in
      `content.ts` now correctly handles groups and paths in align/distribute subtrees.)
- [x] Penpot team/custom font lookup for `penpot_measure_text` — if the
      requested font family is not found on Google Fonts, all Penpot teams
      accessible to the configured access token are searched for a matching
      custom/team font variant (`get-font-variants` → `download-font`). The
      "normal" style is preferred when multiple variants exist for the same
      family+weight; if none match anywhere, a combined error message names
      both sources. (Done — see `font-metrics.ts`:`fetchPenpotFontBytes`;
      `PenpotFontClient` interface keeps the module decoupled from
      `rpc-client.ts` so unit tests can supply a plain mock.)
- [x] Add a variant to an already-existing component/group.
      `penpot_add_variant` appends a new variant to an existing variant group
      container by re-adding the container frame via `add-obj` with the new
      variant's root id appended to its `shapes` array (the same
      delete-and-recreate-through-`add-obj` trick used by
      `penpot_reorder_shapes`, avoiding the `mov-objects` silent-no-op
      pitfall noted below). The new component is registered in the same
      `update-file` call.
- [x] `penpot_list_pages` / `penpot_rename_page` / `penpot_delete_page` —
      `penpot_create_page` exists and now so does the rest of the page CRUD:
      `penpot_list_pages` returns every page's id and name (in order) without
      pulling the full shape tree; `penpot_rename_page` renames a page in place;
      `penpot_delete_page` removes it (guards against deleting the last page of
      a file). Both mutations go through `update-file` with `mod-page` /
      `del-page` change types (Penpot has no `rename-page`; sending it was an
      HTTP 400 until this was run live), the same single-round-trip path every other
      content tool uses.
- [x] SSO/OIDC-only instance support for `penpot_export_shape` via
      `PENPOT_AUTH_TOKEN_COOKIE`. (Done — in addition to the existing
      `PENPOT_LOGIN_EMAIL`/`PENPOT_LOGIN_PASSWORD` password-login path,
      you can now set `PENPOT_AUTH_TOKEN_COOKIE` to a raw `auth-token`
      cookie value obtained by completing the OIDC/SSO flow in a real
      browser. The profile-id is fetched via `get-profile` on first use;
      if the cookie expires a clear error message explains how to renew
      it. `PENPOT_LOGIN_EMAIL`/`PENPOT_LOGIN_PASSWORD` takes precedence
      when both are set. Fully headless OIDC automation — driving the
      redirect flow without a browser — is still not implemented, as
      the cookie-passthrough approach covers the SSO gap without adding
      a Playwright dependency.)
- [x] Unit coverage for `rpc-client.ts`, `transit.ts`, and
      `tools/project-files.ts` — currently zero unit tests, only reachable
      via the integration suite that's excluded from CI. Mocking `fetch`
      for status-code branching (204, 401/403 retry, non-2xx →
      `PenpotRpcError`) would catch regressions in CI instead of only on a
      manual integration run.
- [x] Gradient and image fills — `Fill`/`Stroke` in `shape-builders.ts`
      only carry a flat `color`/`opacity`; Penpot supports linear/radial
      gradient fills and image fills, neither reachable from any tool
      today. Likely the highest-value gap, since most real designs use at
      least one gradient or image fill somewhere. (Done — `fills` array on
      every non-text shape (`rect`, `frame`, `circle`, `path`, `bool`) in
      `penpot_add_shapes`/`penpot_update_shapes`/`penpot_batch` accepts
      entries of `type` `"solid"`, `"linear-gradient"`, `"radial-gradient"`,
      or `"image"`. Gradient stops may use `{ token: "name" }` references
      against the token file's `colors` table. Image fills reference an
      already-uploaded Penpot media object by `mediaId` UUID — the caller
      must upload the image to Penpot first (via the Penpot UI or a
      separate tool). When `fills` is provided it overrides the legacy
      `fillColor`/`fillOpacity` shorthand entirely; backward compatibility
      is preserved for all existing callers using `fillColor`/`fillOpacity`.
      The `Fill` type in `shape-builders.ts` is now a union of `SolidFill`,
      `GradientFill`, and `ImageFill`; `extractEditableFields` round-trips
      all three types from `get-file`'s camelCase response back to the
      kebab-case form `add-obj` expects.)
- [x] Image shapes / asset upload — there's no `image` shape builder and
      no upload-media RPC call anywhere; `image`/`svg-raw` shapes are only
      handled via a generic geometry-only fallback in
      `penpot_update_shapes`. Blocks any workflow that needs to bring in
      photos, icons, or existing SVG art. (Done — `penpot_upload_media`
      uploads a media asset to a Penpot file and returns `{ id, name,
      width, height, mtype }`. Three source modes: `filePath` (the MCP
      server reads a local file and POSTs it as multipart), `url` (Penpot's
      server fetches the image directly — nothing passes through the MCP
      server, uses `create-file-media-object-from-url`), or `dataBase64`
      (base64-encoded bytes, requires `mtype`). The returned `id` is then
      passed as `mediaId` when calling `penpot_add_shapes` with
      `type: "image"`; `mediaWidth`/`mediaHeight`/`mtype` come from the
      same response. The `image` shape builder sets `type: "image"` with a
      `metadata: { id, width, height, mtype }` block (Penpot's wire format,
      verified from `schema:image-attrs` in `shape.cljc`) plus the standard
      geometry and selrect/transform fields. `penpot_update_shapes` now
      handles image shapes with a dedicated case (instead of the previous
      generic fallback) and accepts `mediaId`/`mediaWidth`/`mediaHeight`/
      `mtype` patch fields to swap the displayed image in place. MIME type
      is auto-detected from file extension for `filePath` uploads
      (`.png`→`image/png`, `.jpg`/`.jpeg`→`image/jpeg`, `.svg`→
      `image/svg+xml`, `.webp`, `.gif`, `.avif`).)
- [x] Opacity/hidden/locked/blend-mode flags (Done — all four fields now available in shape builders and `penpot_update_shapes` schema: opacity (0-1 numeric), hidden (boolean), blocked (boolean), blendMode (string). Extraction via `extractEditableFields` converts wire-format "blend-mode" to camelCase "blendMode" for consistent builder interface. Unit and integration tests verify round-trip through Penpot's RPC API.)
- [x] Rich per-range text formatting — `text()` in `shape-builders.ts`
      always emits a single paragraph with one style run; no per-
      character-range styling, text-align, line-height, letter-spacing,
      or text-decoration. (Done — `penpot_add_shapes` and
      `penpot_update_shapes` both accept a `paragraphs` array on text
      shapes. Each paragraph sets `textAlign` plus typography defaults
      (`fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `lineHeight`,
      `letterSpacing`, `textDecoration`, `textTransform`, `fills`/`fillColor`);
      its `ranges` array holds one or more text runs that may individually
      override any of those fields. Multiple paragraphs produce separate
      paragraph nodes (line-break boundaries). `growType`
      (`"auto-width"` | `"auto-height"` | `"fixed"`) and `verticalAlign`
      (`"top"` | `"center"` | `"bottom"`) are also now settable on text
      shapes. The legacy `characters`/`fontFamily`/`fontSize`/`fontWeight`/
      `fillColor` shorthand is fully preserved for callers that don't need
      per-range control. `extractEditableFields` now returns a full
      `paragraphs` array for text shapes so a geometry-only update patch
      (`x`/`y`/`width`/`height` only) no longer collapses a rich-text shape
      back to single-paragraph. Verified field names against Penpot's
      `common/src/app/common/types/text.cljc` `text-node-attrs` /
      `paragraph-attrs` / `root-attrs`.)
- [x] Group/ungroup as first-class tools — `group()` already exists as an
      internal builder, but nothing exposes grouping existing shapes or
      ungrouping a group via an MCP tool. (Done — `penpot_group_shapes` takes
      a `shapeIds` array of sibling shapes (all must share the same parent)
      and wraps them in a new group at the topmost selected shape's z-order
      position; the group's bounding box is the union of the children's
      corner `points` (rotation-aware bounds). `penpot_ungroup_shapes` takes a
      `groupId` and dissolves it: each child is reparented to the group's
      former parent at the group's z-order position (preserving relative
      child order) and the group shape is deleted. Both are implemented as
      single `update-file` change-sets — group creation sends `add-obj` for
      the new group, one `add-obj` per child (to update `parent-id`) and an
      `add-obj` for the updated parent's `shapes` array; ungroup does the
      same in reverse then appends a `del-obj`. Requires siblings only —
      shapes with different parents must be moved to a common parent first.)
- [x] Resize constraints — Penpot's `constraints-h`/`constraints-v`
      (how a shape behaves when its parent resizes) are never set or
      exposed in `EditableShapeFields` or the update patch schema.
      (Done — `constraintsH` (`left`/`right`/`leftright`/`center`/`scale`) and
      `constraintsV` (`top`/`bottom`/`topbottom`/`center`/`scale`) are now
      accepted by every shape builder (`rect`, `frame`, `text`, `circle`,
      `path`, `bool`, `group`, `image`), emitted as `constraints-h`/
      `constraints-v` in the wire format. Both fields are settable at creation
      time via `penpot_add_shapes` and patchable via `penpot_update_shapes`/
      `penpot_batch`; `extractEditableFields` reads them back from `get-file`'s
      camelCase response so a partial update patch preserves the existing
      constraints when neither field is included in the patch.)
- [x] Batch/whole-page export — `penpot_export_shape` takes exactly one
      `shapeId` per call, with no multi-shape or multi-page batch export,
      and only `png`/`svg` (no PDF). (Done — `penpot_export_batch` accepts
      either a `shapeIds` array (same `pageId`, any mix of `format`/`scale`)
      or a `shapes` array where each entry may carry its own `pageId`, `format`,
      `scale`, and `name` — enabling whole-file exports across multiple pages in
      a single `POST /api/export` call. Parsing each result's `~:uri`/
      `~:mtype`/`~:filename` via `matchAll` on the transit+json response; asset
      downloads are parallelised. Both tools also accept `pdf` as a format value.
      Multi-page export was previously gated on the MCP schema, not the
      exporter-client, which already sent per-spec `pageId`s.)
- [x] Shared-library components — `penpot_list_components` and
      `penpot_add_component_instance` only look at the current file's own
      `components` map; there's no support for pulling components from a
      separate connected shared-library file. (Done — `penpot_list_components`
      now accepts `includeLibraries: true`, which calls `get-file-libraries` to
      enumerate all linked library files (direct and transitive) and then calls
      `get-file` on each to read its `components` map; each library component
      entry carries a `libraryFileId` and `libraryFileName` field in the
      response. `penpot_add_component_instance` now accepts an optional
      `libraryFileId`; when supplied, the component's main-instance tree is
      looked up in that library file instead of the current file, and the
      cloned instance's root `component-file` field is set to the library
      file's id (matching what Penpot's own editor writes for cross-file
      component instances). Note: `get-file-libraries` returns file metadata
      only — it does not include shape/component data — so a separate
      `get-file` call per library is necessary to enumerate components; this
      is the same two-step pattern Penpot's own frontend uses.)
- [x] Comments API — `penpot_list_comment_threads` lists all threads for a file;
      `penpot_get_comments` fetches the replies inside a thread;
      `penpot_create_comment_thread` pins a new thread to a canvas position
      (x/y + optional `frameId`); `penpot_create_comment` adds a reply;
      `penpot_update_comment` edits an existing comment's text;
      `penpot_resolve_comment_thread` marks a thread resolved or reopens it;
      `penpot_delete_comment` removes a single reply; and
      `penpot_delete_comment_thread` removes a whole thread and all its replies.
      All eight tools go through `PenpotRpcClient` methods that send
      kebab-case JSON params to the `get-comment-threads` /
      `create-comment-thread` / `update-comment-thread` / `delete-comment` /
      etc. RPC endpoints (same call pattern as every other tool). Wire format
      verified against Penpot's frontend source (`data/comments.cljs`):
      `position` is a nested `{ x, y }` JSON object; `frame-id` is optional
      on creation (omit to place on the page root); `is-resolved` controls
      thread resolution state.
- [x] Text search-and-replace across a file — `penpot_replace_text` finds
      every text shape on a page whose runs contain a literal search string and
      rewrites all occurrences in a single `update-file` call. Matching is
      case-insensitive by default (`caseSensitive: true` to override); an
      optional `limit` caps the number of shapes touched; empty `replacement`
      deletes matches. Replacement is per text-run (leaf node): a search string
      that spans two adjacent runs within a paragraph is not matched — this
      covers the common case where all text is in a single run per paragraph.
      (Done — regex metacharacters in the search string are escaped so `.` /
      `*` / `(` etc. are always matched literally, not as pattern operators.)
- [x] Cross-page/whole-file undo — `penpot_checkpoint` now accepts an optional
      `pageId`; omit it to snapshot every page in the file in one call.
      `penpot_restore_checkpoint` restores all snapshotted pages in a single
      `update-file` call. Checkpoints still live in server memory and don't
      survive a restart; persistence across restarts is still not implemented
      (callers needing that should snapshot via `penpot_get_file_snapshot`
      themselves). (Done — `Checkpoint` in `checkpoints.ts` now holds a
      `pages` map (pageId → objects) instead of a single `pageId`/`objects`
      pair; the restore loop iterates every entry and accumulates all changes
      before sending one `update-file` call — the same single-round-trip
      pattern used by `penpot_batch`.)
- [x] Fully headless OIDC/SSO login — drive the redirect flow without a
      browser, instead of requiring `PENPOT_AUTH_TOKEN_COOKIE` to be
      obtained manually beforehand. (Done — `PENPOT_OIDC_USERNAME` +
      `PENPOT_OIDC_PASSWORD` trigger a new `'oidc'` auth mode in the
      exporter client. The server follows Penpot's `/api/auth/oauth/{provider}`
      redirect chain to the identity provider's login page via plain HTTP
      (Node.js `http`/`https` modules, no browser dependency), parses the
      HTML login form heuristically to identify username/email and password
      fields (including hidden CSRF/state fields, which are preserved and
      re-submitted verbatim), and captures the resulting `auth-token`
      cookie. Multi-step flows — where the IdP shows username on page 1
      and password on page 2 (Authentik-style) — are handled by a
      MAX_FORM_STEPS loop that re-parses and re-submits until the cookie
      appears. 307/308 redirects preserve POST method+body; 301/302/303
      switch to GET per RFC 7231. The cookie jar correctly captures
      Penpot's own state/CSRF cookies set on the initial redirect so they
      are forwarded to the IdP's callback. Re-logs in automatically on
      401/403 (same as password mode). `PENPOT_OIDC_PROVIDER` controls
      the provider name (default `"oidc"`). Does not work for
      JavaScript-driven IdP login pages — use `PENPOT_AUTH_TOKEN_COOKIE`
      for those. Unit-tested via injected mock fetcher; integration test
      requires a live OIDC provider and is not in CI.)
- [x] Checkpoint persistence across server restarts — checkpoints
      (`penpot_checkpoint`/`penpot_restore_checkpoint`) currently live only
      in the MCP server's own memory and are lost on restart. Persisting
      them to disk (or letting the caller supply a checkpoint id to
      save/load) would let a long-running multi-step edit survive a server
      restart mid-way through. (Done — set `PENPOT_CHECKPOINTS_PATH` to a
      local directory; the server writes each checkpoint as `<uuid>.json`
      into that directory and reloads all files from it at startup.
      `initCheckpointStore(dir)` is called once in `server.ts` main;
      `saveCheckpoint` is now async and awaits the `writeFile` so the
      caller knows immediately if the write failed; `deleteCheckpoint` is
      also async and removes the corresponding file from disk. No change
      to the in-memory behaviour when the env var is unset.)
- [x] Single-call multi-page batch export — `penpot_export_batch` exports
      multiple shapes on one page in a single call; exporting across pages
      still requires one call per `pageId`. Worth revisiting if batch
      export becomes a bottleneck for whole-file exports. (Done — `penpot_export_batch`
      now accepts either `shapeIds` (single-page shorthand, backward-compatible) or a
      `shapes` array where each entry carries its own `pageId`, `format`, `scale`, and
      optional `name`. The exporter-client already sent per-spec `pageId`s in a single
      `POST /api/export`; the only change was widening the MCP tool's Zod schema to
      expose this capability. Cross-field validation (at least one of `shapeIds`/`shapes`;
      not both; `pageId` required for `shapeIds`; every `shapes` entry has a `pageId`
      either per-entry or via the top-level default) is done with `.refine()` on a
      separate `exportBatchInput` schema while `exportBatchBaseSchema` (the raw
      `ZodObject`) is passed to the MCP SDK's `inputSchema` to preserve `.shape`.
      Correction: the single `POST /api/export` never worked for more than one
      shape. Asked for several exports at once, Penpot's exporter answers with
      one zip archive of them, not one resource each, so every multi-shape
      call failed with "Expected 2 export result(s) but got 1 URI(s)" (found
      on the first run with exporter credentials). `exportShapesBatch` now
      sends one export request per shape, four at a time, after logging in
      once. Covered live by `test/integration/export.test.ts`.)
- [x] Stale-write detection via `revn` — every write tool
      (`penpot_update_shapes`/`penpot_batch`/`penpot_restore_checkpoint`/etc.)
      currently sends `update-file` blind, without checking the file's
      current `revn` (revision number) first. If a human has the file open
      in the Penpot editor and edits concurrently with an agent session,
      whichever write lands second silently overwrites the other with no
      error. Penpot's own `update-file` RPC takes a `revn` and is expected
      to reject a change-set built against a stale one; today nothing here
      reads or checks it beforehand. Fix is to fetch current `revn` before
      writing and surface a clear "file changed underneath you, re-fetch
      and retry" error on rejection, rather than actually merging concurrent
      edits (which would need Penpot's own operational-transform logic).
      (Done — `PenpotStaleWriteError` is thrown by `updateFile` in
      `rpc-client.ts` whenever the `update-file` response includes a
      non-empty `lagged` array, meaning Penpot applied change-sets from
      another session before ours. Penpot's collaborative engine still
      applies our write on top, so the write succeeds at the HTTP level,
      but the error surfaces the concurrent-edit situation with a clear
      message that names the new `revn` and tells the caller to re-fetch
      via `penpot_get_file_snapshot` before making further edits. Applies
      to all write tools automatically — `penpot_add_shapes`,
      `penpot_update_shapes`, `penpot_delete_shapes`, `penpot_batch`,
      `penpot_restore_checkpoint`, `penpot_group_shapes`,
      `penpot_ungroup_shapes`, `penpot_clone_shapes`, `penpot_reorder_shapes`,
      `penpot_align_shapes`, `penpot_distribute_shapes`, page CRUD, etc. —
      since they all go through `updateFile`. `PenpotStaleWriteError`
      carries `laggedCount` (number of concurrent change-sets) and `result`
      (the full `update-file` response, including the new `revn`) so
      callers that need the new revision can read it from the error rather
      than requiring an additional round trip. Correction: `lagged` is every
      change-set stored after the `revn` sent, the one the call itself just
      wrote included — Penpot's `files_update.clj` says so in as many words
      ("Every change stored after the incoming revision, this one included").
      Treating any non-empty `lagged` as a conflict made every write report
      "1 concurrent change-set(s)" whether or not anyone else had the file
      open. `updateFile` now ignores entries carrying its own `session-id`
      and counts only the others.)
- [x] Version history / branching support — `penpot_list_file_snapshots` lists all named
      snapshots for a file (both user-created versions and system auto-backups);
      `penpot_create_file_snapshot` saves the current state as a named version (optional
      `label`; Penpot generates a timestamp label when omitted);
      `penpot_restore_file_snapshot` rolls the live file back to any listed snapshot
      (Penpot automatically creates a system backup of the current state before applying
      the restore, so a restore is itself undoable by restoring the most-recent system
      entry); `penpot_rename_file_snapshot` renames a user-created snapshot;
      `penpot_delete_file_snapshot` removes one; `penpot_lock_file_snapshot` /
      `penpot_unlock_file_snapshot` pin/unpin a snapshot against accidental deletion
      (only the snapshot's creator can lock/unlock, and only user-created snapshots
      support locking — system backups expire automatically). `penpot_get_file_snapshot_data`
      returns the full file content at a specific snapshot for read-only inspection or
      comparison without touching the live file. Wire format verified against
      `backend/src/app/rpc/commands/files_snapshot.clj` and
      `backend/src/app/features/file_snapshots.clj`.
- [x] Text shapes keep their text styles through headless edits, and can be
      recoloured — recolouring a text via `penpot_update_shapes` left it in
      its old colour and stripped `typographyRefId`/`typographyRefFile`/
      `fontId`/`fontVariantId` from its content, detaching it from the
      design system's text styles. (Done — the cause was one thing:
      `penpot_update_shapes` and `penpot_replace_text` rebuilt a text's
      content tree through `text()` from `extractEditableFields`, which
      only carries the attributes the builders model. Anything else was
      dropped, and the rebuilt content took its fills from the old first
      run, so a `fillColor`/`fills` patch never reached the text. Both tools
      now edit the content tree `get-file` returned in place
      (`mapTextNodes` in `shape-builders.ts`) and send the rest back as it
      came. Penpot kebab-cases every key of a JSON request body
      (`json/read-kebab-key` in its HTTP middleware), so the camelCase
      content round-trips. A `characters` patch now keeps the first run's
      style instead of falling back to Inter 14. Patching a font field
      drops the text-style link, and a new family or weight also drops the
      font ids. `restoreShapeAsAddObj` no longer deletes a text's
      `growType`, which made `penpot_restore_checkpoint` reset it.
      `penpot_clone_shapes` was not at fault: it copies content untouched.
      New text can carry the link too — `typographyRefId`/
      `typographyRefFile`/`fontId`/`fontVariantId` on a simple text, a
      paragraph, or a range; key names from Penpot's `types/text.cljc`
      `text-typography-attrs`/`text-font-attrs` and its OpenAPI spec. Unit
      tests in `test/unit/text-style-preservation.test.ts`; the live check
      is "text styles survive headless edits" in the integration suite.)
- [x] Structural edits use Penpot's own changes — `penpot_reorder_shapes`,
      `penpot_group_shapes`, `penpot_ungroup_shapes`, reorder ops in
      `penpot_batch` and `penpot_restore_checkpoint` re-added a parent
      through `add-obj` with a rewritten `shapes` array. (Done — run live,
      that had two faults. `add-obj` appends the shape to its parent's
      children, and the root frame is its own parent, so any top-level use
      left the root frame listing itself as a child. And ungroup deleted
      the group while it still listed its children, so `del-obj` took them
      too: ungrouping deleted the shapes. All five now use `mov-objects` /
      `reorder-children`. Those were written off earlier as silent no-ops;
      the cause is that Penpot types their shape-id lists as `any`, so over
      JSON the ids stay strings and match nothing. Sent as transit+json
      with real UUIDs (`updateFileTransit` in `rpc-client.ts`) they work.
      Moving instead of re-adding also stops grouping from resetting a
      text's grow mode.)
- [x] Faults found by running the integration suite against a live
      instance, which the false stale-write error had been masking (65 of
      78 tests failed on it). (Done — `opacity`/`hidden`/`blocked`/
      `blendMode` were accepted by `penpot_add_shapes` and never passed to
      the builders; `penpot_upload_media` sent Node's whole Buffer pool
      instead of the file for anything small (`content.buffer`); page
      rename used a change type Penpot does not have. `PenpotRpcError` now
      carries Penpot's own `code`/`hint`/`explain` in its message, which is
      how the last two were found. Three tests were wrong rather than the
      code: a corrupt PNG fixture, `ranges[].characters` for `text`, and a
      one-variant variant group. `penpot_list_projects`/`penpot_list_files`
      now leave out entries in Penpot's trash, which Penpot keeps listing
      for a week with a `deletedAt` — every scratch project the suite makes
      and deletes was showing up as a project.)
- [x] Tokens and text layout stay honest on edit. (Done — a shape re-sent
      after an edit kept its `applied-tokens` binding for the edited
      attribute, and a text kept `position-data`, Penpot's cache of laid-out
      glyph runs with their text and fills. Now the binding for each
      attribute a patch sets is removed, as Penpot's own
      `generate-unapply-tokens` does, with the key sets from
      `shape-attr->token-attrs`; a moved or cloned text has its
      `position-data` shifted, as Penpot's `move` does; a recoloured text
      has the fills of its `position-data` runs changed with it; and an edit
      to a text's characters, font or box drops it, since it would describe
      the old text.)
- [x] `penpot_replace_colors` / `penpot_list_colors` / `penpot_move_shapes` /
      `penpot_list_text_styles` — bulk recolouring was out of reach of tool
      calls (a screen is about a thousand shapes, each needing its own
      patch), a container could not be moved with its contents, and a text
      style could only be linked by copying every value off an existing
      text. (Done — see "What this does". Text styles are read from
      `data.typographies` of the file or of the library named by
      `typographyRefFile`; `penpot_add_shapes` and `penpot_batch` fill a
      text in from the style it names, and an unknown style id is an error
      rather than a dangling link.)
- [x] Prototypes — links between boards and named starting points, so a
      set of screens can be played in Penpot's viewer. (Done — see
      "What this does". `interactions` is an ordinary shape attribute and
      travels inside the same `add-obj` the other edits use; leaving the
      key out of a re-added shape clears it. Flows are page data with a
      change of their own, `set-flow` `{ page-id, id, params }`, where
      `params` is `{ id, name, starting-frame }` or `null` to delete; the
      page then carries `flows`, a map by id, and loses the key with its
      last flow. All of it works as JSON. Checked in Penpot's source and
      live: `delay` is not in the interaction schema but is kept; a
      `slide` animation must carry `way`, `direction` and `offset-effect`
      and a `push` must carry `direction`, so they are filled in with
      Penpot's defaults; the editor writes `position-relative-to` and
      `preserve-scroll` on every link whatever its action, which is why a
      field that does not apply is dropped rather than refused. The viewer
      builds its screens from every board on the page without
      `hide-in-viewer`, nested ones included, and goes to a destination by
      its index among them, falling back to the first — hence the
      top-level-board rule and the hiding of nested boards. Deviations
      from the plan: destination ids are remapped on clone rather than
      dropped, with the leftovers reported; deleting a board cleans up
      flows and links as the editor does, which the plan did not ask for.)
- [x] Copying shapes to another page — `penpot_clone_shapes` takes
      `targetPageId`. (Done — see "What this does". No new change type:
      the same `add-obj` changes, sent with the target page's id, in the
      one `update-file` call. What differs from a clone on the same page
      follows Penpot's own paste, read from its source
      (`generate-duplicate-changes`, `remap-interactions`): the copies
      have no parent of their own on the other page, so they go to its top
      level unless one is named; an interaction whose destination is not
      among the copies is removed, since the board it led to is not on
      that page. Penpot's paste turns a copied main into a new component;
      here it becomes a copy of the same component, see the next entry. Also new, on any
      page: a board cloned into another shape through `parentId` is hidden
      from the viewer, as when the editor moves one there, and a
      `parentId` that is not on the page is refused instead of being sent
      to Penpot. Checked live: the copies as Penpot stores them, and a
      board copied to another page renders byte for byte like its source.)
- [x] Component copies as Penpot makes them — a clone of a component's
      main was a second shape tagged as that main, and a copy placed with
      `penpot_add_component_instance` was not a component root. (Done —
      both builders now follow Penpot's `make-component-instance` and the
      component rules of its duplicate (`generate-duplicate-shape-change`),
      read from its source and checked against the 613 copies in a real
      file that this server could not have written, where every one
      agrees. Every node of a copy
      carries `shape-ref` to the node of the main it was made from and
      none carries `main-instance`, `touched`, `variant-id` or
      `variant-name`; the root carries `component-id`, `component-file`
      and `component-root: true`; no other node carries `component-root`
      at all — the old `false` on children is not "absent" to Penpot,
      whose test for a nested copy is `nil?`. A component nested in the
      main keeps its own `component-id`/`component-file` in the copy,
      which the old code stripped, and is linked to its place in the
      main. A copy that lands inside another component, by Penpot's
      `in-any-component?` test on its new parent, is a nested copy and
      gets no `component-root`; a nested copy cloned out onto the page
      gets it. Why a second main matters: Penpot's delete collects the
      `component-id` of every deleted shape tagged `main-instance` and
      deletes those components. Deviations: Penpot duplicates a main into
      a new component, which was not built — the clone is a copy of the
      same component, and a board of variants, which takes mains only,
      refuses clones. The rest of that duplicate, added after: a node of
      a nested copy is linked to its place in the outer component's main,
      so a nested copy cloned out of its copy is relinked with Penpot's
      `advance-shape-ref`, one step along the chain of mains per copy it
      leaves (`get-nesting-level-delta`); run over the 168 nested copies
      of that real file, at depths 0 to 2, it lands every one on its own
      component's main and every direct child under that main's root. A
      node that is part of a copy without being a component, cloned on
      its own, is detached (`detach-shape`), while a component nested
      under it stays a copy and becomes a component root; a nested copy
      that leaves the copy it was swapped into drops its `swap-slot-…`
      entry from `touched`. A grid board's `layout-grid-cells` name the
      shapes in each cell by id, so a clone's cells are remapped to the
      clones (`remap-grid-cells`), for `penpot_add_component_instance` as
      well; Penpot takes the cells back through `add-obj` in the
      camelCase `get-file` returns them in.)
- [x] A copy or a move keeps the shape whole — a cloned and then moved
      screen exported with every icon and stripe gone and white boxes where
      unfilled frames had been. (Done — four faults, each in where a
      shape's geometry lives. (1) A path's or bool's `content` is in page
      coordinates, and `get-file` returns it as an SVG path string; clone
      left it at the source's coordinates and a move ran the string through
      the path builder, which wants an array, leaving a 1×1 shape at the
      origin. Both now translate it, as Penpot's own `move` does
      (`translateShape`/`translatePathContent` in `shape-builders.ts`).
      (2) A move re-sent every shape through `penpot_update_shapes`' rebuild,
      and the frame builder's default fill is white, so `fills: []` came
      back white. A move now sends each shape back as it was, moved, and an
      update leaves fills, strokes and shadows it wasn't asked to change
      exactly as they are. (3) A shape's `transform` is its rotation only —
      Penpot applies it about the shape's centre itself. The builders wrote
      a pivot-relative matrix and clone added (dx, dy) to it, so a rotated
      shape rendered displaced by exactly that matrix's translation and an
      offset clone rendered off its own board. (4) `selrect` is the shape's
      box before rotation; only `points` are rotated. The builders wrote the
      rotated bounding box there, and Penpot re-derives width/height from
      `selrect` whenever it transforms a shape, as its exporter does: a
      120×60 rect came out 134×112. None of this showed in the data the
      integration suite read back; all of it showed in the first exported
      image. `test/integration/export.test.ts` now exports a board, its
      clone and the moved clone and requires the three images to be
      identical. Alignment and group bounds read a shape's visible box from
      its `points` now that `selrect` no longer carries the rotation.)
- [x] Five things an agent had been working around. (Done — (1) `textAlign`
      was "ignored": at the top level of a simple text or of a patch it was
      not in the schema and was dropped unread, and where it was written, a
      new text defaults to "auto-width", whose box hugs the text and leaves
      nothing to align in. It is now accepted in both places, and a text
      aligned other than left defaults to "auto-height". Looking at that in
      an export showed a third fault: rich text given without a font was
      not drawn at all. Runs now carry their paragraph's style, and a font
      and fill are always written. (2) A `{ "token" }` colour is linked to
      Penpot's token of that name when the file has it with that colour —
      on add, update and `penpot_replace_colors` — instead of always being
      written plain; see "Known limitations" for when it cannot be.
      (3) A shape added under a board without `frameId` got the page root
      as its frame, which puts it in two places at once. `frameId` now
      follows from `parentId` everywhere a tool takes one. (4) A text that
      grows with its content is measured and resized when
      `penpot_update_shapes`, `penpot_batch` or `penpot_replace_text`
      changes its words or font, unless the patch gives a height. (5) Two
      tool calls for the same file started together both read the same
      revision, and the second reported the first as another session's
      write. The server now runs calls for one file one after another
      (`file-lock.ts`).)
- [x] Component-instance drift/override visibility — Penpot's composition
      model is tokens → elements → components (with variants) → screens
      built from component instances, and today the tools that read shape
      state (`penpot_get_shape`, `penpot_find_shapes`) don't surface where a
      shape sits in that hierarchy. A component instance's `shape-ref` link
      to its main component (and whether it has drifted — fields overridden
      since being placed, or fully detached) is invisible: an agent editing
      an instance via `penpot_update_shapes` can't currently tell "this edit
      creates a per-instance override" from "this edit changes a raw shape,"
      which matters for keeping instances honestly in sync with their
      component rather than silently diverging the way ad-hoc UI edits can.
      Scope: extend `penpot_get_shape`/`penpot_find_shapes` to report
      link state (`linked` / `detached` / not-an-instance) and, when linked,
      which fields differ from the main component's current definition —
      read-only visibility first; explicit detach/relink tools and
      discovery-first tool guidance (checking `penpot_list_components`
      before creating shapes that duplicate an existing component) are
      possible natural follow-ons once drift is at least visible.
      (Done — both `penpot_get_shape` and `penpot_find_shapes` now include
      component link state in their output. `penpot_get_shape` adds a
      top-level `componentInfo` field with `linkState` (`"linked"` /
      `"detached"` / `"not-an-instance"` / `"main-component-root"`), the
      `componentId` and `componentFileId` when present, `mainInstanceId` /
      `mainInstancePage` for same-file linked instances, and a `driftedFields`
      array (camelCase field names) listing which visual properties on this
      instance differ from the main component's current definition — empty
      array means fully in sync. `penpot_find_shapes` adds `linkState` and
      `componentId` to each match entry, plus `driftedFields` for same-file
      linked instances. Drift is compared over: `name`, `fills`, `strokes`,
      `shadows`, `opacity`, `hidden`, `blendMode`, `width`, `height`,
      `constraintsH`, `constraintsV`, and `content` (text shapes); position
      `x`/`y` is excluded since every placed instance lives at a different
      canvas location by design. Library components (`componentFile` ≠ current
      file) report `linkState: "linked"` but `driftedFields` is omitted since
      the library file's pages would require an extra RPC call — use
      `penpot_get_shape` on a library instance root, then follow its
      `mainInstanceId`/`mainInstancePage` manually if cross-file drift is
      needed.)

