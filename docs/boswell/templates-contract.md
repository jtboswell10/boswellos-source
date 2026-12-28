# Page templates: contract

A template is a saved copy of one page's title, icon and body. Making a page from it
copies it again, so later changes to either never touch the other.

The "Rules for every lane" in `guests-contract.md` apply here word for word.

## What we use
- The open `templates` table and `attachments.template_id`, both already in the database. No migration.
- Our own module `apps/server/src/boswell/templates/` and client folder `apps/client/src/boswell/templates/`.
- NOT used: `settings.templates.allowMemberTemplates`. Changing it goes through the licence check, so we leave it alone
  and decide by space role. Nothing here calls `licenseCheckService` or reads `Feature.TEMPLATES`.

## Who can do what
- See and use a template: whole-workspace ones (`space_id` null), every member; a space's own, anyone with a role in that space.
- Save a page as a template: must be able to view the page (validateCanView). Into a space: writer or admin there.
  For the whole workspace: workspace owner or admin only.
- Rename, describe, replace, delete: whoever made it, an admin of its space, or a workspace owner/admin
  (for a space template, a workspace admin still needs a role in that space; workspace admin alone gives no space access).
- Make a page from it: the same create check as a normal new page (validateCanCreate on the space, edit on the parent page if given).
- Every miss is a 404 that doesn't say whether the template exists. Session sign-in and existing member tokens only; never guests.
  Do not add these routes to the API-key route list.

## Routes, all POST, workspace taken from the session
- `/api/page-templates/list {spaceId?}` -> `{ items: Template[] }`: built-in starters, whole-workspace, and those of
  spaces the person belongs to; with `spaceId`, that space's own plus the first two. Ordered by title. No content.
  Template = `{id, title, description, icon, spaceId, spaceName?, builtIn, creatorName?, updatedAt?, canManage}`
- `/get {templateId}` -> Template plus `content`, for the preview.
- `/save-page {pageId, title, description?, spaceId: string|null}` -> Template
- `/update {templateId, title?, description?, icon?}` ; `/replace {templateId, pageId}` ; `/delete {templateId}`
- `/use {templateId, spaceId, parentPageId?}` -> the new page, same shape as `/api/pages/create`. Throttled with TEMPLATE_USE.
- `/apply {templateId, pageId}` -> fills an EMPTY page the person can edit; 409 when it already has content.
  It writes through the collaboration server (the same path the API's page update uses), not straight to the row,
  because the person has the page open.
- Limits: title 200 characters, description 500, 500 live templates per workspace.

## Copying (both directions)
- Follow `duplicatePage` in `page.service.ts`: strip `comment` marks, give files new ids with `replaceAttachmentIds`,
  copy the stored file, insert the `attachments` row (`template_id` set and `page_id` null on a template, the reverse on a page),
  rebuild `ydoc` and `text_content`. Copy only files owned by the source. Reuse its helpers; don't fork them.
- A file that can't be copied is logged and skipped, as duplicatePage does. It never leaves the copy pointing at the source's file.
- New pages also need transclusion rows, the watcher, and the PAGE_CREATED event, so search, the sidebar and the change feed see them.
  Prefer `pageService.create` where it fits.
- Only the page itself is copied, not its subpages. Databases (`is_base`) are refused: "Databases can't be saved as templates yet."
- The cover photo is not kept (the table has no column for it).

## Deleting
- Soft: set `deleted_at`. The upstream repo's reads don't filter that column, so use our own queries that always do.
  Its `deleteTemplate` is a hard delete; don't call it. Pages already made from the template are unaffected.
- Files of a deleted template must stop being served. If the open file route can still reach them, fix it there with one condition.

## Built-in starters (in code, ids `starter:<name>`, can't be changed)
Meeting notes, Project plan, Weekly plan, Decision. Short: headings, a few prompts, task lists. Plain English, no em dashes.

## Client
- "New from template" sits beside "New page" in the space sidebar, and in the menu that adds a subpage. It opens one picker:
  search box, list, read-only preview, "Use template". At 390 px the list and preview are separate steps.
- Page menu: "Save as template" (title, description, where: this space or everyone; everyone shown only to workspace admins).
- `/templates`: the list with rename, replace, delete. Replaces the paid page at that route; `/templates/:templateId` opens the preview there.
- The empty page's "Template" chip opens the picker and uses `/apply`.
- Replace each `ee` import with ours and remove the upgrade tooltip on: space menu item, global sidebar item, empty-page chip.
  Remove the paid "allow member templates" setting row rather than leaving it dead.
- A source test in the style of `tables/no-ee-base-imports.test.ts` keeps `ee` out of our folder.

## Done means
- Server tests: each permission line above, another workspace's template, a space the person isn't in, a file copied and its old id gone,
  comments stripped, a deleted template not listed, used or served, 409 on a page with content.
- Client tests: picker, save form, the 390 px steps.
- One walk-through on the test stack: save a page with an image as a template, make a page from it, delete the template,
  image still shows on the new page. Desktop and 390 px, light and dark.
