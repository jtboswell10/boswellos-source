// BoswellOS databases (AGPL-3.0).
// Cleans a view's saved config: unknown keys are dropped, the filter and
// sorts are checked against the database's live columns.
import { BadRequestException } from '@nestjs/common';
import { sanitizeFilter, sanitizeSorts } from './query-builder';
import { PROPERTY_ID_RE, PropertyLike, ViewConfig } from './tables.types';

function idList(raw: unknown, what: string): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new BadRequestException(`View ${what} must be a list of column ids`);
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string' || !PROPERTY_ID_RE.test(v)) {
      throw new BadRequestException(`View ${what} must be a list of column ids`);
    }
    if (!out.includes(v)) out.push(v);
  }
  if (out.length > 200) throw new BadRequestException(`View ${what} is too long`);
  return out;
}

export function sanitizeViewConfig(raw: unknown, props: PropertyLike[]): ViewConfig {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('View config must be an object');
  }
  const c = raw as Record<string, unknown>;
  const out: ViewConfig = {};

  if (c.filter !== undefined) out.filter = sanitizeFilter(c.filter, props, false);
  if (c.sorts !== undefined) out.sorts = sanitizeSorts(c.sorts, props, false);
  if (c.hidden !== undefined) out.hidden = idList(c.hidden, 'hidden');
  if (c.order !== undefined) out.order = idList(c.order, 'order');
  if (c.widths !== undefined && c.widths !== null) {
    if (typeof c.widths !== 'object' || Array.isArray(c.widths)) {
      throw new BadRequestException('View widths must be an object of column id to pixels');
    }
    const widths: Record<string, number> = {};
    for (const [k, v] of Object.entries(c.widths as Record<string, unknown>)) {
      if (!PROPERTY_ID_RE.test(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 40 || v > 2000) {
        throw new BadRequestException('View widths must be between 40 and 2000 pixels');
      }
      widths[k] = Math.round(v);
    }
    out.widths = widths;
  }
  if (c.wrap !== undefined) {
    if (typeof c.wrap !== 'boolean') throw new BadRequestException('View wrap must be true or false');
    out.wrap = c.wrap;
  }
  // A column that was deleted or changed type no longer groups anything: drop it.
  if (typeof c.groupBy === 'string' && props.some((p) => p.id === c.groupBy && p.type === 'select')) {
    out.groupBy = c.groupBy;
  }
  return out;
}
