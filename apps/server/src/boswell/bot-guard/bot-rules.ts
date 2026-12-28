// BoswellOS: rules for what API keys (bots) may never do, and how their
// writes are summarised for the write log. Pure functions, unit tested.

// Routes that destroy data for good. Paths are relative to the /api prefix.
// Each entry returns true when the request body asks for a permanent delete.
const HARD_DELETE_RULES: Record<string, (body: any) => boolean> = {
  // pages: soft delete (trash) is fine, permanentlyDelete is not
  '/pages/delete': (body) => body?.permanentlyDelete === true || body?.permanentlyDelete === 'true',
  // spaces: same split
  '/spaces/delete': (body) => body?.permanentlyDelete === true || body?.permanentlyDelete === 'true',
  // attachments/files are removed from storage outright
  '/attachments/delete': () => true,
  // comments are deleted from the table, there is no trash for them
  '/comments/delete': () => true,
  // groups and workspace members are removed outright
  '/groups/delete': () => true,
  '/workspace/members/delete': () => true,
  // databases: a forced column edit clears cells (a lossy type conversion or
  // removed select options), so a bot may not force one
  '/tables/properties/update': (body) => body?.force === true || body?.force === 'true',
  // databases: a view is deleted outright (no trash)
  '/tables/views/delete': () => true,
};

export function normalizeRoutePath(url: string): string {
  let path = (url || '').split('?')[0];
  path = path.replace(/\/{2,}/g, '/');
  if (path.startsWith('/api/')) path = path.slice(4);
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path.toLowerCase();
}

export function isHardDeleteRequest(url: string, body: any): boolean {
  const rule = HARD_DELETE_RULES[normalizeRoutePath(url)];
  return rule ? rule(body) : false;
}

const ID_KEY = /(^id$|Id$|Ids$)/;

// Collect ids named in the request body and the created/updated resource.
export function collectTargetIds(
  body: any,
  result: any,
): Record<string, string | string[]> {
  const ids: Record<string, string | string[]> = {};
  if (body && typeof body === 'object') {
    for (const [key, value] of Object.entries(body)) {
      if (!ID_KEY.test(key)) continue;
      if (typeof value === 'string' && value) ids[key] = value;
      else if (Array.isArray(value) && value.every((v) => typeof v === 'string'))
        ids[key] = value.slice(0, 50) as string[];
    }
  }
  // Batch routes name their rows inside the body: updates: [{ rowId }].
  if (body && Array.isArray(body.updates) && !ids.rowIds) {
    const rowIds = body.updates
      .map((u: any) => u?.rowId)
      .filter((v: unknown): v is string => typeof v === 'string');
    if (rowIds.length) ids.rowIds = rowIds.slice(0, 50);
  }
  // databases: a column edit records whether it was forced and what it cleared.
  if (body && (body.force === true || body.force === 'true')) ids.force = 'true';
  const resource = result?.data ?? result;
  if (resource && typeof resource === 'object' && typeof resource.lost === 'number') {
    ids.lost = String(resource.lost);
  }
  if (resource && typeof resource === 'object') {
    if (typeof resource.id === 'string') {
      ids.resultId = resource.id;
    } else if (typeof resource.page?.id === 'string') {
      // databases: tables/create returns { page, properties, views, ... }
      ids.resultId = resource.page.id;
    } else if (typeof resource.property?.id === 'string') {
      ids.resultId = resource.property.id;
    }
    // databases: rows/create and rows/restore return { items: Row[] }
    if (Array.isArray(resource.items)) {
      const resultIds = resource.items
        .map((i: any) => i?.id)
        .filter((v: unknown): v is string => typeof v === 'string');
      if (resultIds.length) ids.resultIds = resultIds.slice(0, 50);
    }
  }
  return ids;
}
