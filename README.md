# penpot-headless

An MCP server that manages Penpot projects, files and designs through
Penpot's RPC API. No browser and no Penpot plugin session are needed.

- **npm:** `@nakukryskin/penpot-headless-mcp`
- **No project knowledge built in.** There are no hardcoded colours, fonts
  or Penpot addresses. Each project gives its own configuration and token
  file.
- **Origin.** Continues
  [`@ai-dala/penpot-headless`](https://github.com/tvolodi/penpot-mcp) by
  Volodymyr Tytenko from its version 0.3.0. See
  [Credits and license](#credits-and-license).

## Contents

- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Tools](#tools)
- [Shapes](#shapes)
- [Text](#text)
- [Components and variants](#components-and-variants)
- [Prototypes](#prototypes)
- [Undo and versions](#undo-and-versions)
- [Export](#export)
- [Token file](#token-file)
- [Known limitations](#known-limitations)
- [Development](#development)
- [Credits and license](#credits-and-license)

## Quick start

1. **Make a Penpot access token.** In Penpot: Account settings → Access
   tokens. On a self-hosted instance this section is hidden unless the
   backend and frontend start with `enable-access-tokens` in `PENPOT_FLAGS`.
2. **Write a token file** for your project. See [Token file](#token-file).
3. **Register the server** in your coding agent. One command does it for
   Claude Code, Cursor, VS Code, Codex and
   [others](https://www.npmjs.com/package/add-mcp):

   ```sh
   npx add-mcp @nakukryskin/penpot-headless-mcp --name penpot-headless \
     --env 'PENPOT_BASE_URL=${PENPOT_BASE_URL}' \
     --env 'PENPOT_ACCESS_TOKEN=${PENPOT_ACCESS_TOKEN}' \
     --env 'PENPOT_TOKENS_PATH=${PENPOT_TOKENS_PATH}'
   ```

   [add-mcp](https://www.npmjs.com/package/add-mcp) asks which agents to set
   up, and asks for each value. Keep the single quotes, so that your shell
   leaves the `${...}` names alone.

   - **All your projects.** Add `-g`. Without it, the server is set up for
     the current project only.
   - **Keep the token out of git.** Without `-g`, the configuration is
     written into the current project, with your access token in it. Add
     `--gitignore` to keep those files out of git.
   - **No questions.** Add `-a claude-code` (or another agent's name) and
     `-y`, and give the real values in place of the `${...}` names.

   Or write the configuration by hand:

   ```json
   {
     "mcpServers": {
       "penpot-headless": {
         "command": "npx",
         "args": ["-y", "@nakukryskin/penpot-headless-mcp"],
         "env": {
           "PENPOT_BASE_URL": "https://your-penpot-instance.example.com",
           "PENPOT_ACCESS_TOKEN": "your-token-here",
           "PENPOT_TOKENS_PATH": "/path/to/your-project/design-tokens/tokens.json"
         }
       }
     }
   }
   ```

Rendering shapes to images needs a login as well. See [Export](#export).

<details>
<summary>Run from a local clone instead of the published package</summary>

```json
{
  "mcpServers": {
    "penpot-headless": {
      "command": "npx",
      "args": ["tsx", "/path/to/penpot-mcp/src/server.ts"],
      "env": {
        "PENPOT_BASE_URL": "https://your-penpot-instance.example.com",
        "PENPOT_ACCESS_TOKEN": "your-token-here",
        "PENPOT_TOKENS_PATH": "/path/to/your-project/design-tokens/tokens.json"
      }
    }
  }
}
```

</details>

## Configuration

All settings are environment variables.

| Variable | Needed | Purpose |
|---|---|---|
| `PENPOT_BASE_URL` | Always | Address of your Penpot instance. |
| `PENPOT_ACCESS_TOKEN` | Always | The access token from step 1 above. |
| `PENPOT_TOKENS_PATH` | Optional | Path to the token file. Default: `./design-tokens/tokens.json`. |
| `PENPOT_CHECKPOINTS_PATH` | Optional | A directory. When set, checkpoints are kept there and survive a restart of the server. |
| `PENPOT_LOGIN_EMAIL`, `PENPOT_LOGIN_PASSWORD` | Export, option A | Password login. |
| `PENPOT_OIDC_USERNAME`, `PENPOT_OIDC_PASSWORD` | Export, option B | Headless OIDC/SSO login. |
| `PENPOT_OIDC_PROVIDER` | Optional, option B | Name of the OAuth provider on your Penpot instance. Default: `oidc`. |
| `PENPOT_AUTH_TOKEN_COOKIE` | Export, option C | An `auth-token` cookie copied from a browser. |

The three export options are explained under [Export](#export). Set one of
them, or none if you do not need rendering.

## Tools

### Teams, projects, files and pages

| Tool | What it does |
|---|---|
| `penpot_list_teams` | Lists the teams the token can reach. |
| `penpot_list_projects`, `penpot_create_project`, `penpot_rename_project`, `penpot_delete_project` | Projects of a team. |
| `penpot_list_files`, `penpot_create_file`, `penpot_rename_file`, `penpot_delete_file` | Files of a project. |
| `penpot_get_file_snapshot` | Reads a whole file: its pages, shape tree and current revision. |
| `penpot_list_pages`, `penpot_create_page`, `penpot_rename_page`, `penpot_delete_page` | Pages of a file. The last page of a file cannot be deleted. |

### Read

| Tool | What it does |
|---|---|
| `penpot_get_shape` | One shape by id, with its children if wanted. Also reports its component link state. |
| `penpot_find_shapes` | Searches a page by type, name, text and other filters. |
| `penpot_list_components` | The components of a file and, on request, of its libraries. |
| `penpot_list_text_styles` | The text styles of a file and of its libraries. |
| `penpot_list_colors` | The distinct colours used on a page or under given shapes. |
| `penpot_list_flows` | The prototype flows of a page. |
| `penpot_measure_text` | The real width and height of a string in a given font. Creates nothing. |
| `penpot_load_token_config` | Reads and validates the token file. |

### Create

| Tool | What it does |
|---|---|
| `penpot_add_shapes` | Adds shapes to a page. See [Shapes](#shapes). |
| `penpot_upload_media` | Uploads an image to a file, for use in an `image` shape or an image fill. |
| `penpot_create_component` | Makes a component from a tree of shapes. |
| `penpot_add_component_instance` | Places a copy of a component. |
| `penpot_create_variant_group`, `penpot_add_variant` | Make a set of variants, or add one variant to a set. |

### Change

| Tool | What it does |
|---|---|
| `penpot_update_shapes` | Changes fields of existing shapes in place. |
| `penpot_move_shapes` | Moves shapes by `dx`/`dy`, each with everything inside it. |
| `penpot_clone_shapes` | Duplicates shapes, on the same page or onto another page. |
| `penpot_delete_shapes` | Deletes shapes. A board or group goes with its children. |
| `penpot_replace_text` | Finds and replaces text on a page. |
| `penpot_replace_colors` | Swaps colours across a page or under given shapes. |
| `penpot_batch` | Runs many create, update, delete and reorder steps as one change. |

### Arrange

| Tool | What it does |
|---|---|
| `penpot_group_shapes`, `penpot_ungroup_shapes` | Group sibling shapes, or dissolve a group. |
| `penpot_reorder_shapes` | Changes stacking order among siblings. |
| `penpot_align_shapes`, `penpot_distribute_shapes` | Align on an edge or centre, or make gaps equal. |

### Prototype

| Tool | What it does |
|---|---|
| `penpot_set_flow`, `penpot_delete_flow`, `penpot_list_flows` | Named starting boards for Penpot's viewer. |

Links between boards are the `interactions` field of a shape. See
[Prototypes](#prototypes).

### Undo and version history

| Tool | What it does |
|---|---|
| `penpot_checkpoint`, `penpot_restore_checkpoint`, `penpot_discard_checkpoint` | An undo point kept by this server. |
| `penpot_list_file_snapshots`, `penpot_create_file_snapshot`, `penpot_restore_file_snapshot` | Penpot's own saved versions of a file. |
| `penpot_rename_file_snapshot`, `penpot_delete_file_snapshot`, `penpot_lock_file_snapshot`, `penpot_unlock_file_snapshot` | Manage saved versions. |
| `penpot_get_file_snapshot_data` | Reads the file as it was at a saved version. |

### Comment

| Tool | What it does |
|---|---|
| `penpot_list_comment_threads`, `penpot_get_comments` | Read threads of a file and the replies in a thread. |
| `penpot_create_comment_thread` | Pins a new thread at a position on the canvas (`x`/`y`, optional `frameId`). |
| `penpot_create_comment`, `penpot_update_comment`, `penpot_delete_comment` | Add, edit or remove a reply. |
| `penpot_resolve_comment_thread`, `penpot_delete_comment_thread` | Resolve or reopen a thread, or remove it with its replies. |

### Render

| Tool | What it does |
|---|---|
| `penpot_export_shape` | Renders one shape, or a whole page, to PNG, SVG or PDF. |
| `penpot_export_batch` | Renders several shapes, on any pages, in one call. |

## Shapes

### Shape types

`penpot_add_shapes` takes a list of shapes. Each has a `type`:

| Type | Notes |
|---|---|
| `rect` | Rectangle. |
| `frame` | A board. May have an auto-layout. |
| `text` | See [Text](#text). |
| `circle` | An ellipse inside `x`/`y`/`width`/`height`. |
| `path` | `content` is a list of `{ command, params }` segments. The box is worked out from the content. |
| `bool` | A boolean operation on its children, which are added with the bool's id as `parentId`. `boolType` is `union`, `difference`, `intersection` or `exclusion`. Penpot's editor computes the resulting outline when the file is opened. |
| `image` | Shows an uploaded image. Takes `mediaId`, `mediaWidth`, `mediaHeight` and `mtype` from `penpot_upload_media`. |

To put a shape inside another, give the outer shape an `id` and use it as
the inner shape's `parentId`. The board a shape belongs to (`frameId`)
follows from `parentId`.

### Common fields

Not every field applies to every type.

| Field | Meaning |
|---|---|
| `fillColor`, `fillOpacity` | A plain fill. |
| `fills` | A list of fills: `solid`, `linear-gradient`, `radial-gradient` or `image`. Replaces `fillColor`/`fillOpacity` when given. |
| `stroke` | Colour and width of the outline. |
| `shadows` | A list of shadows. See [Token file](#token-file) for the form. |
| `r1`–`r4` | Corner radii. |
| `rotation` | Degrees, clockwise, about the shape's centre. |
| `opacity`, `hidden`, `blocked`, `blendMode` | Opacity from 0 to 1, hidden, locked, blend mode. |
| `constraintsH` | `left`, `right`, `leftright`, `center` or `scale`: what the shape does when its parent is resized. |
| `constraintsV` | `top`, `bottom`, `topbottom`, `center` or `scale`. |
| `interactions` | Prototype links. See [Prototypes](#prototypes). |

A colour is a hex string or `{ "token": "name" }`. Gaps, padding, margins,
minimum and maximum sizes and corner radii are a number or
`{ "token": "name" }`. See [Token file](#token-file).

### Images

`penpot_upload_media` uploads an image to a file. Give it one of:

- `filePath`: a local file;
- `url`: an address that Penpot's server fetches itself;
- `dataBase64` with `mtype`: the bytes, base64-encoded.

It returns `id`, `width`, `height` and `mtype`. Use the `id` as the
`mediaId` of an `image` shape or of an image fill.

### Auto-layout

- A `frame` may have a `layout`: flex or grid, with direction, gap, padding
  and alignment. A grid also takes its row and column tracks.
- Any shape may have a `layoutItem`: its sizing, alignment, margins and
  minimum and maximum size inside an auto-layout parent. Inside a grid it
  also takes row, column and span.

### Editing

`penpot_update_shapes` changes a shape in place by id.

- Only the fields you pass are changed. Children, component tags, layout
  and the fills, strokes and shadows you did not name stay as they are.
- A change of position, size or rotation recomputes the shape's box and
  transform, so a partial edit cannot leave them out of step.
- `clearStroke` and `clearShadows` remove strokes and shadows.
- `layout` (boards) and `layoutItem` are set or replaced. A layout cannot
  be removed from a board.
- On a `path`, pass a new `content` to change its outline. Its position
  and size come from the content and cannot be set on their own.
- On an `image`, `mediaId` and its fields swap the picture.

`x`/`y` on `penpot_update_shapes` moves that one shape only, and leaves the
children of a board or group behind. Use `penpot_move_shapes` to move a
shape with everything inside it.

### Cloning

`penpot_clone_shapes` duplicates shapes with new ids, each with everything
inside it.

- `dx`/`dy` offset each clone from its source. Without them the clone sits
  on top of its source.
- `parentId` puts every clone under another shape.
- `targetPageId` copies onto another page of the same file: at its top
  level, or under `parentId`, which is then a shape of that page. The
  coordinates stay the same, plus `dx`/`dy`.

Prototype links:

- A link between two boards copied in the same call leads to the copy.
- On the same page, links that still lead outside the call are listed as
  `externalLinks`.
- On another page, links to boards left behind are removed and listed as
  `droppedLinks`. Flows are not copied.

Components:

- The clone of a copy of a component is another copy of it.
- The clone of a component's main is a copy of that component too, never a
  second main. This holds when the main is cloned inside a board.
- A cloned set of variants is a plain board that holds a copy of each
  variant.
- A copy nested inside another copy, cloned out of it, becomes a copy on
  its own, linked to its own component.
- A shape that is only a part of a copy, cloned on its own, becomes a plain
  shape.
- A cloned grid board's cells hold the clones.

### Arranging

- **Group.** `penpot_group_shapes` wraps sibling shapes in a new group.
  All must have the same parent. The group takes the place of the topmost
  shape in the stacking order. `penpot_ungroup_shapes` puts the children
  back under the group's parent, at the group's place, and deletes the
  group.
- **Stacking order.** `penpot_reorder_shapes` takes an `action`: `front`,
  `back`, `forward`, `backward`, or `before`/`after` another sibling given
  as `targetId`. It does not move a shape to another parent.
- **Align.** `penpot_align_shapes` lines up two or more shapes: `left`,
  `right`, `top`, `bottom`, `center-h` or `center-v`.
- **Distribute.** `penpot_distribute_shapes` makes the gaps between three
  or more shapes equal, `horizontal` or `vertical`. The two outermost
  shapes stay where they are.

Align and distribute use each shape's visible box, so rotated shapes line
up as they are drawn. A board or group moves with everything inside it.

### Many edits in one call

`penpot_batch` applies an ordered list of `create`, `update`, `delete` and
`reorder` steps as one change to the file. Each step takes the same fields
as the matching tool. A `create` step may set its own `id`, and a later
step in the same call may use that id as `parentId` or change that shape.
A whole form or card grid can be built in one call.

### Finding shapes

- `penpot_find_shapes` filters a page by `type`, `name` (exact),
  `nameContains`, `textContains`, `isComponentInstance`, `isRoot` and
  `hasInteractions`. All given filters must match. With no filter it lists
  the whole page. `limit` caps the result.
- `penpot_get_shape` returns one shape. `includeDescendants` and `maxDepth`
  set how much of its subtree comes back.

### Colours in bulk

- `penpot_list_colors` lists the distinct colours on a page, or under given
  shapes, with how often each is a fill, stroke, shadow or text colour.
- `penpot_replace_colors` swaps colours across the same scope in one call.
  Every fill (gradient stops included), stroke, shadow and text colour
  equal to a `from` colour becomes its `to` colour, which is a hex string
  or `{ "token": "name" }`.

This is how a copy of a light screen is turned dark without reading its
thousand shapes back.

### Edits by two parties at once

- Calls for the same file run one after another inside this server.
- If someone else changed the file while a tool was writing, for example a
  person in Penpot's editor, the tool reports a stale write and names the
  new revision. Penpot has applied the write all the same. Read the file
  again before further edits.

## Text

### New text

- **Simple text:** `characters`, `fontFamily`, `fontSize`, `fontWeight`,
  `fillColor`, `textAlign`.
- **Rich text:** `paragraphs`. Each paragraph sets `textAlign` and the
  defaults for its text (`fontFamily`, `fontSize`, `fontWeight`,
  `fontStyle`, `lineHeight`, `letterSpacing`, `textDecoration`,
  `textTransform`, `fillColor`/`fills`). Its `ranges` are runs of text that
  may each change any of those.
- `growType` is `auto-width`, `auto-height` or `fixed`. `verticalAlign` is
  `top`, `center` or `bottom`.
- A new text is `auto-width`. A text aligned other than left is
  `auto-height`, because a box that hugs its text leaves nothing to align
  in.

### Text styles

- Give a text, a paragraph or a range the style's `typographyRefId`, plus
  `typographyRefFile` for a style in a linked library. The style's font,
  size, weight, line height, letter spacing and case are filled in. A value
  you pass yourself wins. An unknown style id is an error.
- `penpot_list_text_styles` lists the styles with the id pair for each.
- `fontId`/`fontVariantId` name a Penpot font directly.

### Editing text

- `fillColor`/`fills` on `penpot_update_shapes` recolour the whole text.
  The text keeps its text style and font ids.
- `fontFamily`, `fontSize` or `fontWeight` detach the text from its text
  style, as editing the font in Penpot's editor does.
- New `characters` keep the style of the first run.
- A text that grows with its content is measured and resized when its
  words or font change, unless the edit gives a height.

### Find and replace

`penpot_replace_text` replaces every occurrence of a literal string in the
texts of a page, in one change.

- Case is ignored unless `caseSensitive` is `true`.
- `limit` caps the number of texts changed.
- An empty `replacement` deletes the matches.

### Measuring

`penpot_measure_text` returns the width and height a string will have in a
given font family, size and weight. It looks for the font on Google Fonts
first, then among the custom fonts of the Penpot teams the token can reach.
It splits on `\n`. With `maxWidth` it also returns the line breaks for a
box of that width.

## Components and variants

- **Make a component.** `penpot_create_component` takes the same shapes as
  `penpot_add_shapes`. Give them `id`s to nest them. The one shape with no
  parent among them is the root.
- **Place a copy.** `penpot_add_component_instance` places a copy of the
  component, linked to it as Penpot links its own copies. Placed on its
  own, the copy is a component root. Placed inside another component
  (`parentId` in its main or in a copy of it), it is a nested copy.
- **List components.** `penpot_list_components` returns each component's
  `componentId`, `name`, `mainInstanceId` and `mainInstancePage`, and for a
  variant its `variantId` and `variantProperties`.
- **Libraries.** With `includeLibraries: true` the list also has the
  components of linked library files. Pass a component's `libraryFileId` to
  `penpot_add_component_instance` to place it.
- **Variants.** `penpot_create_variant_group` groups two or more components
  into one set with shared properties, for example a Button with
  Type = Primary or Secondary. `penpot_add_variant` adds a variant to an
  existing set, given its `containerId`.
- **Link state.** `penpot_get_shape` returns `componentInfo`: a `linkState`
  of `linked`, `detached`, `not-an-instance` or `main-component-root`. For
  a copy of a component in the same file it also returns `driftedFields`,
  the fields that differ from the main. `penpot_find_shapes` returns the
  same two values for each match.

## Prototypes

Any shape can carry `interactions`: what Penpot's viewer does when the
shape is clicked, hovered, and so on.

- Set them at creation with `penpot_add_shapes` or a `penpot_batch` create.
- On an existing shape, `interactions` on `penpot_update_shapes` or a batch
  update replaces the shape's list. `clearInteractions: true` empties it.

`{ "destinationId": "<board>" }` alone means "on click, go to that board".
A hover is a `mouse-enter` and `mouse-leave` pair.

| Field | Values | Applies to |
|---|---|---|
| `eventType` | `click` (default), `mouse-enter`, `mouse-leave`, `mouse-press`, `mouse-over`, `after-delay` (boards only) | all |
| `actionType` | `navigate` (default), `open-overlay`, `toggle-overlay`, `close-overlay`, `prev-screen`, `open-url` | all |
| `destinationId` | a board at the top level of the same page | `navigate`, overlays (optional for `close-overlay`) |
| `delay` | milliseconds, default 600 | `after-delay` |
| `preserveScroll` | boolean | `navigate` |
| `overlayPosType` | `center` (default), `manual`, `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right` | `open-overlay`, `toggle-overlay` |
| `overlayPosition` | `{ x, y }` from the top-left of the shape's board; makes the placing `manual` | `open-overlay`, `toggle-overlay` |
| `positionRelativeTo`, `closeClickOutside`, `backgroundOverlay` | shape id, boolean, boolean | `open-overlay`, `toggle-overlay` |
| `url` | an http(s) address | `open-url` |
| `animation` | `{ animationType: dissolve \| slide \| push, duration, easing, direction, way, offsetEffect }` | `navigate`, overlays (`push`: `navigate` only) |

### What is refused

A link that the viewer could not play is refused, and nothing is written:

- a destination that is not a top-level board of the page;
- a shape that links to itself or to its own board;
- `after-delay` on anything but a board.

A field that does not apply to the action is left out, not refused. So a
list read back from a shape can be written again as it is.

### Flows

A flow is a named board that the viewer starts from.

- `penpot_set_flow` makes or renames a flow.
- `penpot_delete_flow` removes one.
- `penpot_list_flows` lists the flows of a page, with the address the
  viewer plays each at.

### Reading and keeping the wiring

- `penpot_find_shapes { hasInteractions: true }` lists the whole wiring of
  a page. `penpot_get_shape` returns the links of one shape. Both use the
  form the tools take, with the name of the destination board added.
- `penpot_delete_shapes` removes the flow that started on a deleted board
  and the links that led to it, as Penpot's editor does.
- The viewer lists every board as a screen unless the board is hidden from
  it. A board made inside another board is therefore hidden from the
  viewer (`hideInViewer`), as in Penpot's editor. The field can be set on
  a board at creation and with `penpot_update_shapes`.

## Undo and versions

### Checkpoints

A checkpoint is an undo point kept by this server.

- `penpot_checkpoint` records the shapes and returns a `checkpointId`. With
  `pageId` it covers one page. Without it, every page of the file.
- `penpot_restore_checkpoint` undoes everything since, a wrong
  `penpot_delete_shapes` included. You can restore to the same checkpoint
  many times.
- `penpot_discard_checkpoint` frees it.

Checkpoints live in the server's memory and are lost when it restarts. Set
`PENPOT_CHECKPOINTS_PATH` to keep them on disk.

### Saved versions

These are Penpot's own versions of a file, as "Save version" in its editor.

- `penpot_create_file_snapshot` saves the current state, with an optional
  `label`.
- `penpot_restore_file_snapshot` rolls the file back to a version. Penpot
  saves a backup first, so a restore can itself be undone.
- `penpot_lock_file_snapshot` protects a version from deletion.
- `penpot_get_file_snapshot_data` reads the file as it was at a version,
  without changing the live file.

## Export

`penpot_export_shape` renders one shape to PNG, SVG or PDF. Pass a page's
root frame to render the whole page. `penpot_export_batch` renders several
shapes and returns them in the order asked:

- `shapeIds`: shapes that are all on one `pageId`;
- `shapes`: entries that each may have their own `pageId`, `format`,
  `scale` and `name`.

The rendering is done by Penpot's own exporter, the service a self-hosted
Penpot already runs. This package starts no browser.

### Export needs a login

Penpot's exporter does not accept an access token. It reads only the
`auth-token` cookie of a logged-in session. Set one of these three options.
If more than one is set, the first in this order is used. With none of them
set, the export tools are not registered and every other tool works as
before.

**Option A: password login.** Set `PENPOT_LOGIN_EMAIL` and
`PENPOT_LOGIN_PASSWORD`. The server logs in, keeps the cookie, and logs in
again when it expires.

> The login and `PENPOT_ACCESS_TOKEN` must belong to the same Penpot
> account, or to accounts with access to the same team. Otherwise the
> render fails with a silent 10-second timeout.

**Option B: headless OIDC/SSO login.** Set `PENPOT_OIDC_USERNAME` and
`PENPOT_OIDC_PASSWORD`. The server follows Penpot's redirect to the
identity provider, fills in its login form and takes the cookie. It logs in
again on expiry.

- Works with providers that send a plain HTML login form: Keycloak,
  Authentik, Dex and similar.
- Does not work with login pages driven by JavaScript: Google, Microsoft,
  Okta hosted login.
- Set `PENPOT_OIDC_PROVIDER` if your Penpot instance names its provider
  something other than `oidc`.

**Option C: a cookie from your browser.** Set `PENPOT_AUTH_TOKEN_COOKIE`.
Use this where option B cannot reach. The server cannot renew this cookie
and reports clearly when it has expired. To get the value:

1. Open your Penpot instance in a browser and log in.
2. Open DevTools → Application → Cookies → your Penpot domain.
3. Copy the value of the `auth-token` cookie. Copy the value only, not the
   whole `Cookie:` header.

<details>
<summary>Example configuration for each option</summary>

Add these to the `env` block from [Quick start](#quick-start). With
`add-mcp`, pass each one as another `--env 'NAME=value'`.

Option A:

```json
"PENPOT_LOGIN_EMAIL": "same-account-as-the-token@example.com",
"PENPOT_LOGIN_PASSWORD": "that-account's-password"
```

Option B:

```json
"PENPOT_OIDC_USERNAME": "your-idp-username-or-email",
"PENPOT_OIDC_PASSWORD": "your-idp-password"
```

Option C:

```json
"PENPOT_AUTH_TOKEN_COOKIE": "the-auth-token-cookie-value-from-your-browser"
```

</details>

## Token file

```json
{
  "colors": {
    "accent": "#7AA2FF",
    "bg-surface": "#111726"
  },
  "fonts": {
    "sans": { "family": "Inter", "weights": ["400", "500", "600"] }
  },
  "spacing": {
    "sm": 8,
    "md": 16,
    "lg": 24
  },
  "radii": {
    "sm": 4,
    "md": 8,
    "pill": 999
  },
  "shadows": {
    "card": {
      "style": "drop-shadow",
      "color": "#000000",
      "opacity": 0.3,
      "offsetX": 4,
      "offsetY": 4,
      "blur": 8,
      "spread": 2
    }
  }
}
```

Only `colors` is required. A `{ "token": "name" }` reference is resolved
against this file when the tool is called.

| Where | Accepts | Resolved against |
|---|---|---|
| Any colour | hex string or `{ "token": "accent" }` | `colors` |
| Layout gaps and padding, `layoutItem` margins, minimum and maximum sizes | number or `{ "token": "sm" }` | `spacing` |
| Corner radii `r1`–`r4` | number or `{ "token": "sm" }` | `radii` |
| An entry of `shadows` | `{ style, color, opacity, offsetX, offsetY, blur, spread }` or `{ "token": "card" }` | `shadows` |

`style` of a shadow is `drop-shadow` (default) or `inner-shadow`. Its
`color` may itself be a token reference.

A token colour is also linked to Penpot's own design token of the same
name, when the file has one with the same colour. See the first item under
[Design tokens](#design-tokens).

## Known limitations

### Design tokens

- **A token colour is linked to Penpot's token only when they agree.** The
  file must have a token of that name and, under the file's active theme,
  it must have the very colour the token file gives. Any other token colour
  is written as a plain colour. Only fill and stroke colours are linked,
  not spacing, radius or shadow tokens.
- **Light and dark sets that share token names.** With the Light theme
  active, the light colours can be linked and the dark ones cannot. Penpot
  shows a linked shape in the active theme's colour, and would put that
  colour back over a dark one the next time it re-applies its tokens. So a
  dark copy of a screen in such a file has plain colours. The token-linked
  way to see a screen dark is to switch the file's theme.

### Text and fonts

- **`penpot_measure_text` does not apply ligatures** (for example "fi" as
  one glyph). It adds up the widths of single glyphs, with kerning. The
  difference is a few percent at most for typical UI text. The library's
  own shaping fails on most current Google Fonts, Inter and Roboto
  included.
- **Custom fonts are matched by family name and weight.** If a weight
  exists in normal and italic, normal is used. A style cannot be chosen.
- **Resizing a text after an edit** measures it with the font of its first
  run. Mixed fonts, text transforms and ligatures are not accounted for. If
  the font is found neither on Google Fonts nor among the team's fonts, the
  text keeps its old size and the tool lists it under `notResized`.
- **`penpot_replace_text` works on one run at a time.** A match that
  spans two runs of a paragraph is not found.

### Export

- **SVG export fails for a text that Penpot's editor has not laid out.**
  That is a text made through this server, or one whose characters, font or
  box were changed through it. Penpot's SVG exporter needs layout data that
  only the editor writes. It waits 30 seconds and returns HTTP 500. PNG and
  PDF export of the same shape work. Moving, cloning and recolouring a text
  keep its layout data and do not cause this. Whether opening the file in
  Penpot restores SVG export has not been tested.

### Components

- **An edit inside a component copy is not recorded as an override.** A
  later sync from the main component can undo it. Recolour the main
  component, or detach the copy.
- **A copy keeps its main's prototype links as they are.** They lead to the
  same boards.
- **Nothing can be cloned into a board that holds a component's variants.**
  Such a board takes variants only. This is where the clone of a variant
  would land by default. Add a variant with `penpot_add_variant`, or pass
  `parentId` to put the clone elsewhere.
- **A duplicated main is a copy, not a new component.** Penpot's editor
  makes a new component out of a duplicated main.
- **Taking a nested copy out of a copy** relinks it by following the chain
  of mains it is linked through. If a main on the way was deleted, the link
  is left as it was. If a main is in a library and Penpot refuses to read
  that file, the clone fails with Penpot's error and nothing is written.
- **A shape cloned or added into a grid board gets no cell of the grid.**
  Penpot's editor gives it one.
- **`driftedFields` is not reported for components from a library.**
- **A layout cannot be removed from a board.** Make a new board without
  one.

### Prototypes

- **A link's destination must be a board at the top level of its page.**
  Penpot's editor also offers boards inside boards, but the viewer cannot
  open those and shows its first screen instead. They are refused here.
- **`interactions` on `penpot_update_shapes` replaces the shape's list.**
  To add a link, pass the existing ones, as `penpot_get_shape` returns
  them, along with the new one.
- **A checkpoint does not hold flows.** It holds a page's shapes, links
  included. Restoring one neither brings back a deleted flow nor removes a
  new one.
- **No public share link.** The viewer address the flow tools return needs
  a Penpot login.
- **`fixed-scroll` cannot be set.** That is fixing a shape in place while
  its board scrolls.

### Writing

- **`penpot_clone_shapes` with `targetPageId` copies within one file.**
- **Two requests instead of one.** `penpot_batch` with a reorder step, and
  `penpot_restore_checkpoint`, send two requests to Penpot. If the second
  fails, the first has already been applied.

### Files written by versions up to 0.3.0

These versions are those of `@ai-dala/penpot-headless`. Current versions do
not make these faults, and do not repair them either.

- **Rotated shapes, offset clones and offset component copies** can have
  geometry that Penpot reads differently from how it was meant. They render
  displaced, and a rotated shape changes size when Penpot next transforms
  it. A path inside an offset clone still has the coordinates of its
  source. Moving such a shape with a current version clears the offset, but
  cannot bring back the path or a correct box. Delete those shapes and make
  them again.
- **The root frame may list itself among its own children.** This happened
  on reordering, grouping, ungrouping or restoring a checkpoint at the top
  level of a page.
- **A board made inside another board is not hidden from the viewer**,
  which lists it as a screen. `penpot_list_flows` names such boards under
  `nestedBoardsShownAsScreens`. Hide them with `penpot_update_shapes`
  (`hideInViewer: true`).
- **Component copies that break Penpot's rules.** A copy placed with
  `penpot_add_component_instance` was not marked a component root and lost
  the identity of any component nested in it. The clone of a component's
  main was a second shape tagged as that main. Do not delete such a clone
  in Penpot's editor: that deletes the component. Remove it with
  `penpot_delete_shapes`, which deletes the shape only.

### What has been checked, and how

- **Prototypes** are checked against the data Penpot stores and the bundle
  its viewer loads. Nobody has clicked through them in a browser.
- **Component copies** are checked against the data Penpot stores, Penpot's
  source, and the copies already present in a real file. They have not
  been opened in Penpot's editor.

## Development

### Tests

| Suite | Command | Needs |
|---|---|---|
| Unit | `npm test` | Nothing. No network and no Penpot account. CI runs this on every push. |
| Integration | `npm run test:integration` | A real Penpot instance: `PENPOT_BASE_URL` and `PENPOT_ACCESS_TOKEN` in `.env`. |
| Both | `npm run test:all` | As above. |

Notes on the integration suite:

- Each test makes its own scratch project and deletes it afterwards, also
  when the test fails.
- It skips itself when the credentials are missing.
- It is run by hand and never in CI, because it writes to a real Penpot
  account.
- The export tests also need `PENPOT_LOGIN_EMAIL` and
  `PENPOT_LOGIN_PASSWORD`.
- The font measuring test needs no Penpot account, but it fetches a font
  from Google Fonts, so it is in this suite. It skips itself when that
  fetch fails.
- Penpot keeps a deleted project in its trash for a week, so the scratch
  projects stay listed there until Penpot purges them.

Run the integration suite before you trust a change to what is sent to
Penpot. Penpot accepting a change is not the same as Penpot's editor
drawing it correctly.

### Using a copy of the code

Most projects can use the published package through `npx`. To keep a copy
of the code in your project instead: copy this directory, run
`npm install`, write a token file, and register the server with
`PENPOT_TOKENS_PATH` pointing at that file. The package depends only on
`@modelcontextprotocol/sdk`, `zod` and `opentype.js`.

### Releasing

Pushing a version tag publishes that version to npm. The workflow
`.github/workflows/publish.yml` checks that the tag equals the version in
`package.json`, runs the type check and the unit tests, and publishes.

```sh
npm version patch        # or minor, or major: sets the version, commits, tags
git push --follow-tags   # the tag starts the workflow
```

The workflow holds no npm token. npm trusts it directly (trusted
publishing). That is set up once, on npmjs.com, in the package's settings
under "Trusted Publisher":

| Field | Value |
|---|---|
| Publisher | GitHub Actions |
| Organization or user | `Nks` |
| Repository | `penpot-mcp` |
| Workflow filename | `publish.yml` |
| Allowed actions | allow `npm publish` |

A package must be on npm before it has settings, so its first version is
published by hand: `npm login`, then `npm publish`.

### Implementation notes

[`docs/implementation-notes.md`](docs/implementation-notes.md) records what
was built and the details of Penpot's wire format found on the way. Read it
before changing how a tool talks to Penpot.

## Credits and license

This is a fork of [tvolodi/penpot-mcp](https://github.com/tvolodi/penpot-mcp)
by Volodymyr Tytenko, published there as `@ai-dala/penpot-headless`. It
continues from version 0.3.0 of that package under a new name.

MIT license. See [`LICENSE`](LICENSE).
