// BoswellOS databases (AGPL-3.0).
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  generateJitteredKeyBetween,
  generateNJitteredKeysBetween,
} from 'fractional-indexing-jittered';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { KyselyTransaction } from '@docmost/db/types/kysely.types';
import { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { PageService } from '../../core/page/services/page.service';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import {
  isColumnType,
  newShortId,
  normalizeTypeOptions,
  optionsOf,
  validateCell,
  isSelectLike,
} from './column-types';
import { convertCells } from './conversion';
import {
  buildFilterSql,
  buildOrderBy,
  buildSearchSql,
  normalizeSearch,
  sanitizeFilter,
  sanitizeSorts,
} from './query-builder';
import { TablesRepo } from './tables.repo';
import {
  CellMap,
  ColumnType,
  LIMITS,
  PropertyDto,
  PropertyLike,
  RowDto,
  TableInfo,
  TypeOptions,
  ViewDto,
} from './tables.types';
import { sanitizeViewConfig } from './view-config';
import { ChangeLogService } from '../changes/change-log.service';
import { ChangeKind, columnNames } from '../changes/changes.types';
import {
  PropertyCreateDto,
  PropertyDeleteDto,
  PropertyUpdateDto,
  RowPageDto,
  RowsCreateDto,
  RowsIdsDto,
  RowsQueryDto,
  RowsReorderDto,
  RowsUpdateDto,
  TableCreateDto,
  TableListDto,
  ViewCreateDto,
  ViewDeleteDto,
  ViewUpdateDto,
} from './tables.dto';

export interface TablesCtx {
  user: User;
  workspace: Workspace;
  /** False for read-only API keys and tokens: reads must not write anything. */
  canWrite: boolean;
  /** True when the request used a bot (API) key; false for a signed-in person; left out when unknown. */
  isBotKey?: boolean;
}

interface CellError {
  rowIndex?: number;
  propertyId?: string;
  reason: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function between(a: string | null, b: string | null): string {
  try {
    return generateJitteredKeyBetween(a, b);
  } catch {
    return generateJitteredKeyBetween(a, null);
  }
}

function betweenN(a: string | null, b: string | null, n: number): string[] {
  try {
    return generateNJitteredKeysBetween(a, b, n);
  } catch {
    return generateNJitteredKeysBetween(a, null, n);
  }
}

function cleanName(raw: unknown, what: string): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new BadRequestException(`${what} needs a name`);
  if (name.length > LIMITS.maxNameLength) {
    throw new BadRequestException(`${what} names are at most ${LIMITS.maxNameLength} characters`);
  }
  return name;
}

@Injectable()
export class TablesService {
  constructor(
    private readonly repo: TablesRepo,
    private readonly pageRepo: PageRepo,
    private readonly pageAccess: PageAccessService,
    private readonly pageService: PageService,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    /** The change feed. Optional so the service still works without it. */
    @Optional() private readonly changes?: ChangeLogService,
  ) {}

  // ------------------------------------------------------------ change feed
  // Notes go to the change feed after the write is done. They carry ids and
  // column NAMES only, never cell values, and can never fail the request.

  private noteRows(
    ctx: TablesCtx,
    page: { id: string; spaceId: string; title?: string | null },
    kind: ChangeKind,
    rows: { rowId: string; columns?: string[] }[],
  ) {
    try {
      this.changes?.recordMany(
        rows.map((r) => ({
          workspaceId: ctx.workspace.id,
          spaceId: page.spaceId,
          kind,
          pageId: page.id,
          rowId: r.rowId,
          actorId: ctx.user.id,
          actorIsBot: ctx.isBotKey,
          title: page.title ?? null,
          detail: r.columns?.length ? { columns: columnNames(r.columns) } : null,
        })),
      );
    } catch {
      // the feed is never worth a failed write
    }
  }

  private noteColumn(
    ctx: TablesCtx,
    page: { id: string; spaceId: string; title?: string | null },
    detail: Record<string, unknown>,
  ) {
    try {
      this.changes?.record({
        workspaceId: ctx.workspace.id,
        spaceId: page.spaceId,
        kind: 'column.changed',
        pageId: page.id,
        actorId: ctx.user.id,
        actorIsBot: ctx.isBotKey,
        title: page.title ?? null,
        detail,
      });
    } catch {
      // see above
    }
  }

  // ------------------------------------------------------------------ access

  /** Find the database page and check the caller's right to it. */
  private async loadPage(
    ctx: TablesCtx,
    pageId: string,
    mode: 'read' | 'write',
  ): Promise<Page & { canEdit?: boolean }> {
    const page = await this.pageRepo.findById(pageId);
    if (!page || page.workspaceId !== ctx.workspace.id) {
      throw new NotFoundException('Database not found');
    }
    let canEdit = false;
    if (mode === 'write') {
      await this.pageAccess.validateCanEdit(page, ctx.user);
      canEdit = true;
    } else {
      canEdit = (await this.pageAccess.validateCanViewWithPermissions(page, ctx.user)).canEdit;
    }
    if (!page.isBase) throw new BadRequestException('This page is not a database');
    if (mode === 'write' && page.deletedAt) {
      throw new BadRequestException('This database is in the trash, so it is read-only');
    }
    return Object.assign(page, { canEdit: canEdit && !page.deletedAt });
  }

  private asLike(props: PropertyDto[]): PropertyLike[] {
    // A column of a type this version does not know (data from elsewhere) is
    // treated as read-only text: it can be filtered and shown, never written.
    return props.map((p) => {
      const known = isColumnType(p.type);
      return {
        id: p.id,
        name: p.name,
        type: known ? p.type : 'text',
        typeOptions: known ? p.typeOptions : {},
        readOnly: !known,
      } as PropertyLike;
    });
  }

  /**
   * Last step before rows leave the server: drop cells of columns that are not
   * live (the data stays stored), and hide row pages the caller may not read.
   * One permission query per request, not per row.
   */
  private async present(
    ctx: TablesCtx,
    page: Page,
    rows: RowDto[],
    liveIds?: Set<string>,
  ): Promise<RowDto[]> {
    const live = liveIds ?? new Set((await this.repo.properties(page.id)).map((p) => p.id));
    const pageIds = [...new Set(rows.map((r) => r.rowPage?.id).filter((x): x is string => !!x))];
    const readable = pageIds.length
      ? new Set(
          await this.pagePermissionRepo.filterAccessiblePageIds({
            pageIds,
            userId: ctx.user.id,
            spaceId: page.spaceId,
          }),
        )
      : new Set<string>();
    return rows.map((r) => ({
      ...r,
      cells: Object.fromEntries(Object.entries(r.cells).filter(([k]) => live.has(k))),
      rowPage: r.rowPage && readable.has(r.rowPage.id) ? r.rowPage : null,
    }));
  }

  private async buildInfo(page: Page, canEdit: boolean, trx?: KyselyTransaction): Promise<TableInfo> {
    const [properties, views, rowCount] = await Promise.all([
      this.repo.properties(page.id, trx),
      this.repo.views(page.id, trx),
      this.repo.rowCount(page.id),
    ]);
    return {
      page: {
        id: page.id,
        slugId: page.slugId,
        title: page.title ?? null,
        icon: page.icon ?? null,
        spaceId: page.spaceId,
        parentPageId: page.parentPageId ?? null,
        deletedAt: page.deletedAt ? new Date(page.deletedAt).toISOString() : null,
      },
      properties,
      views,
      rowCount,
      canEdit,
    };
  }

  // -------------------------------------------------------------------- list

  async list(ctx: TablesCtx, dto: TableListDto) {
    let spaceIds = await this.spaceMemberRepo.getUserSpaceIds(ctx.user.id, { excludeArchived: true });
    if (dto.spaceId) {
      if (!spaceIds.includes(dto.spaceId)) throw new ForbiddenException();
      spaceIds = [dto.spaceId];
    }
    const rows = await this.repo.listTables({
      workspaceId: ctx.workspace.id,
      spaceIds,
      userId: ctx.user.id,
      canAccess: this.pagePermissionRepo.canUserAccessPageExpression(ctx.user.id),
      query: dto.query?.trim() || null,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        slugId: r.slugId,
        title: r.title ?? null,
        icon: r.icon ?? null,
        spaceId: r.spaceId,
        parentPageId: r.parentPageId ?? null,
        rowCount: Number(r.rowCount),
        updatedAt: new Date(r.updatedAt).toISOString(),
      })),
    };
  }

  // ------------------------------------------------------------ create, info

  private initialProperties(raw: unknown) {
    const input: any[] = raw === undefined || raw === null ? [] : (raw as any[]);
    if (!Array.isArray(input)) throw new BadRequestException('properties must be a list');
    if (input.length > LIMITS.maxProperties) {
      throw new BadRequestException(`At most ${LIMITS.maxProperties} columns are allowed`);
    }
    const names = new Set<string>();
    const defs = input.map((p, i) => {
      if (!isObj(p)) throw new BadRequestException(`properties[${i}] must be an object`);
      const name = cleanName(p.name, `properties[${i}]`);
      if (names.has(name.toLowerCase())) {
        throw new BadRequestException(`Two columns are named "${name}"`);
      }
      names.add(name.toLowerCase());
      if (!isColumnType(p.type)) {
        throw new BadRequestException(`properties[${i}] has an unknown type "${String(p.type).slice(0, 30)}"`);
      }
      const opts = normalizeTypeOptions(p.type, p.typeOptions);
      if (!opts.ok) throw new BadRequestException(`properties[${i}]: ${opts.reason}`);
      return { name, type: p.type as ColumnType, typeOptions: opts.value, isPrimary: p.isPrimary === true };
    });
    const flagged = defs.filter((d) => d.isPrimary);
    if (flagged.length > 1) throw new BadRequestException('Only one column can be the primary column');
    if (flagged.length === 1 && flagged[0].type !== 'text') {
      throw new BadRequestException('The primary column must be a text column');
    }
    if (flagged.length === 0) {
      if (defs.length && defs[0].type === 'text') {
        defs[0].isPrimary = true;
      } else {
        let name = 'Name';
        for (let n = 2; names.has(name.toLowerCase()); n++) name = `Name ${n}`;
        defs.unshift({ name, type: 'text', typeOptions: {}, isPrimary: true });
      }
    }
    const taken = new Set<string>();
    const positions = generateNJitteredKeysBetween(null, null, defs.length);
    return defs.map((d, i) => ({ ...d, id: newShortId(taken), position: positions[i] }));
  }

  async create(ctx: TablesCtx, dto: TableCreateDto): Promise<TableInfo> {
    const defs = this.initialProperties(dto.properties);

    if (dto.parentPageId) {
      const parent = await this.pageRepo.findById(dto.parentPageId);
      if (
        !parent ||
        parent.deletedAt ||
        parent.spaceId !== dto.spaceId ||
        parent.workspaceId !== ctx.workspace.id
      ) {
        throw new NotFoundException('Parent page not found');
      }
      await this.pageAccess.validateCanEdit(parent, ctx.user);
    } else {
      const ability = await this.spaceAbility.createForUser(ctx.user, dto.spaceId);
      if (ability.cannot(SpaceCaslAction.Create, SpaceCaslSubject.Page)) {
        throw new ForbiddenException();
      }
    }

    const page = await this.repo.db.transaction().execute(async (trx) => {
      const created = await this.pageService.create(
        ctx.user.id,
        ctx.workspace.id,
        {
          spaceId: dto.spaceId,
          parentPageId: dto.parentPageId,
          title: dto.title,
          icon: dto.icon,
        } as any,
        trx,
        true,
      );
      for (const d of defs) {
        await this.repo.insertProperty(trx, {
          ...d,
          pageId: created.id,
          workspaceId: ctx.workspace.id,
        });
      }
      await this.repo.insertView(trx, {
        pageId: created.id,
        workspaceId: ctx.workspace.id,
        creatorId: ctx.user.id,
        name: 'Table',
        position: generateJitteredKeyBetween(null, null),
        config: {},
      });
      await this.repo.bumpSchema(trx, created.id);
      return created;
    });

    try {
      this.changes?.record({
        workspaceId: ctx.workspace.id,
        spaceId: page.spaceId,
        kind: 'database.created',
        pageId: page.id,
        actorId: ctx.user.id,
        actorIsBot: ctx.isBotKey,
        title: page.title ?? null,
        detail: { columns: columnNames(defs.map((d) => d.name)) },
      });
    } catch {
      // the feed is never worth a failed write
    }

    const fresh = (await this.pageRepo.findById(page.id)) ?? page;
    return this.buildInfo(fresh, true);
  }

  async info(ctx: TablesCtx, dto: { pageId: string }): Promise<TableInfo> {
    const page = await this.loadPage(ctx, dto.pageId, 'read');
    const canEdit = !!page.canEdit;

    // A page made through the ordinary page route has is_base but no columns
    // and no view yet. Give it a Name column and a Table view.
    if (canEdit && ctx.canWrite) {
      const [props, views] = await Promise.all([
        this.repo.properties(page.id),
        this.repo.views(page.id),
      ]);
      if (!props.length || !views.length) {
        await this.repo.db.transaction().execute(async (trx) => {
          await this.repo.lockPage(trx, page.id);
          const p2 = await this.repo.properties(page.id, trx);
          const v2 = await this.repo.views(page.id, trx);
          if (!p2.length) {
            await this.repo.insertPropertyIfAbsent(trx, {
              id: newShortId(),
              pageId: page.id,
              workspaceId: ctx.workspace.id,
              name: 'Name',
              type: 'text',
              position: generateJitteredKeyBetween(null, null),
              isPrimary: true,
              typeOptions: {},
            });
            await this.repo.bumpSchema(trx, page.id);
          }
          if (!v2.length) {
            await this.repo.insertView(trx, {
              pageId: page.id,
              workspaceId: ctx.workspace.id,
              creatorId: ctx.user.id,
              name: 'Table',
              position: generateJitteredKeyBetween(null, null),
              config: {},
            });
          }
        });
      }
    }
    return this.buildInfo(page, canEdit);
  }

  // -------------------------------------------------------------- properties

  private async positionAfter(
    items: { id: string; position: string }[],
    afterId: string | null | undefined,
    what: string,
    selfId?: string,
  ): Promise<string | undefined> {
    if (afterId === undefined) return undefined;
    const others = items.filter((i) => i.id !== selfId);
    if (afterId === null) return between(null, others[0]?.position ?? null);
    const idx = others.findIndex((i) => i.id === afterId);
    if (idx < 0) throw new BadRequestException(`${what} to place after was not found`);
    return between(others[idx].position, others[idx + 1]?.position ?? null);
  }

  private async assertNameFree(props: PropertyDto[], name: string, selfId?: string) {
    const key = name.toLowerCase();
    if (props.some((p) => p.id !== selfId && p.name.trim().toLowerCase() === key)) {
      throw new BadRequestException(`A column named "${name}" already exists`);
    }
  }

  async propertyCreate(ctx: TablesCtx, dto: PropertyCreateDto): Promise<PropertyDto> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    const name = cleanName(dto.name, 'A column');
    if (!isColumnType(dto.type)) {
      throw new BadRequestException(`Unknown column type "${String(dto.type).slice(0, 30)}"`);
    }
    const opts = normalizeTypeOptions(dto.type, dto.typeOptions);
    if (!opts.ok) throw new BadRequestException(`Type options: ${opts.reason}`);

    const created = await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const props = await this.repo.properties(page.id, trx);
      if (props.length >= LIMITS.maxProperties) {
        throw new BadRequestException(`At most ${LIMITS.maxProperties} columns are allowed`);
      }
      await this.assertNameFree(props, name);
      const position =
        dto.afterPropertyId !== undefined
          ? await this.positionAfter(props, dto.afterPropertyId, 'The column')
          : between(props[props.length - 1]?.position ?? null, null);
      const id = newShortId(new Set(props.map((p) => p.id)));
      const prop = {
        id,
        pageId: page.id,
        workspaceId: ctx.workspace.id,
        name,
        type: dto.type as ColumnType,
        position: position!,
        isPrimary: false,
        typeOptions: opts.value,
      };
      await this.repo.insertProperty(trx, prop);
      await this.repo.bumpSchema(trx, page.id);
      return {
        id,
        pageId: page.id,
        name,
        type: prop.type,
        position: prop.position,
        isPrimary: false,
        typeOptions: opts.value,
      };
    });
    this.noteColumn(ctx, page, { action: 'created', columns: [created.name] });
    return created;
  }

  async propertyUpdate(
    ctx: TablesCtx,
    dto: PropertyUpdateDto,
  ): Promise<{ property: PropertyDto; converted: number; lost: number }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    if (dto.type !== undefined && !isColumnType(dto.type)) {
      throw new BadRequestException(`Unknown column type "${String(dto.type).slice(0, 30)}"`);
    }
    const name = dto.name !== undefined ? cleanName(dto.name, 'A column') : undefined;
    const seen: { nameBefore?: string; touched: boolean } = { touched: false };

    const outcome = await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const props = await this.repo.properties(page.id, trx);
      const target = props.find((p) => p.id === dto.propertyId);
      if (!target) throw new NotFoundException('Column not found');
      seen.nameBefore = target.name;
      if (name !== undefined) await this.assertNameFree(props, name, target.id);

      const newType = (dto.type ?? target.type) as ColumnType;
      const typeChange = newType !== target.type;
      if (typeChange && target.isPrimary) {
        throw new BadRequestException('The primary column is always text and cannot change type');
      }
      if (dto.afterPropertyId === target.id) {
        throw new BadRequestException('A column cannot be placed after itself');
      }

      const patch: { name?: string; type?: ColumnType; typeOptions?: TypeOptions; position?: string } = {};
      if (name !== undefined && name !== target.name) patch.name = name;
      const position = await this.positionAfter(props, dto.afterPropertyId, 'The column', target.id);
      if (position !== undefined) patch.position = position;

      let converted = 0;
      let lost = 0;

      if (typeChange || dto.typeOptions !== undefined) {
        const carry = typeChange && isSelectLike(target.type) && isSelectLike(newType);
        let raw: any =
          dto.typeOptions !== undefined ? dto.typeOptions : carry ? target.typeOptions : typeChange ? {} : target.typeOptions;
        if (isSelectLike(target.type) && isSelectLike(newType) && Array.isArray(raw?.options)) {
          // An option sent without an id whose name matches an existing one
          // (ignoring case and surrounding spaces) is that option.
          const byName = new Map(optionsOf(target.typeOptions).map((o) => [o.name.trim().toLowerCase(), o.id]));
          raw = {
            ...raw,
            options: raw.options.map((o: any) =>
              o && typeof o === 'object' && (o.id === undefined || o.id === null || o.id === '') && typeof o.name === 'string' && byName.has(o.name.trim().toLowerCase())
                ? { ...o, id: byName.get(o.name.trim().toLowerCase()) }
                : o,
            ),
          };
        }
        const norm = normalizeTypeOptions(newType, raw);
        if (!norm.ok) throw new BadRequestException(`Type options: ${norm.reason}`);

        if (typeChange) {
          const cells = await this.repo.cellsOfProperty(trx, page.id, target.id);
          const conv = convertCells(
            { type: target.type, typeOptions: target.typeOptions },
            { type: newType, typeOptions: norm.value },
            cells.map((c) => ({ id: c.id, value: c.value })),
          );
          if (conv.lost > 0 && dto.force !== true) {
            throw new ConflictException({
              statusCode: 409,
              message: `${conv.lost} cell${conv.lost === 1 ? '' : 's'} cannot be converted. Send force: true to clear them.`,
              error: 'Conflict',
              lost: conv.lost,
            });
          }
          await this.repo.writeCells(trx, page.id, target.id, conv.results.map((r) => ({ id: r.id, value: r.value })));
          converted = conv.results.filter((r) => r.value !== null).length;
          lost = conv.lost;
          patch.type = newType;
          patch.typeOptions = conv.typeOptions;
        } else {
          if (isSelectLike(newType)) {
            const keep = new Set(optionsOf(norm.value).map((o) => o.id));
            const removed = optionsOf(target.typeOptions)
              .map((o) => o.id)
              .filter((id) => !keep.has(id));
            // Removing an option clears it from every cell that holds it, so it
            // is treated like a lossy conversion: count first, refuse without force.
            const affected = await this.repo.countOptionUse(
              trx,
              page.id,
              target.id,
              newType as 'select' | 'multiSelect',
              removed,
            );
            if (affected > 0 && dto.force !== true) {
              throw new ConflictException({
                statusCode: 409,
                message: `Removing these options would clear ${affected} cell${affected === 1 ? '' : 's'} (rows in the trash included). Send force: true to clear them.`,
                error: 'Conflict',
                lost: affected,
              });
            }
            await this.repo.removeOptionIds(trx, page.id, target.id, newType as 'select' | 'multiSelect', removed);
            lost = affected;
          }
          patch.typeOptions = norm.value;
        }
      }

      if (Object.keys(patch).length) {
        await this.repo.updateProperty(trx, page.id, target.id, patch);
        await this.repo.bumpSchema(trx, page.id);
        seen.touched = true;
      }
      const fresh = (await this.repo.properties(page.id, trx)).find((p) => p.id === target.id)!;
      return { property: fresh, converted, lost };
    });
    if (seen.touched) {
      const now = outcome.property.name;
      const nameBefore = seen.nameBefore;
      this.noteColumn(ctx, page, {
        action: 'updated',
        columns: [now],
        ...(nameBefore && nameBefore !== now ? { renamedFrom: nameBefore.slice(0, 100) } : {}),
      });
    }
    return outcome;
  }

  async propertyDelete(ctx: TablesCtx, dto: PropertyDeleteDto): Promise<{ ok: true }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    let removed = '';
    await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const props = await this.repo.properties(page.id, trx);
      const target = props.find((p) => p.id === dto.propertyId);
      if (!target) throw new NotFoundException('Column not found');
      if (target.isPrimary) throw new BadRequestException('The primary column cannot be deleted');
      await this.repo.softDeleteProperty(trx, page.id, target.id);
      await this.repo.bumpSchema(trx, page.id);
      removed = target.name;
    });
    this.noteColumn(ctx, page, { action: 'deleted', columns: [removed] });
    return { ok: true };
  }

  // -------------------------------------------------------------------- rows

  async rowsQuery(ctx: TablesCtx, dto: RowsQueryDto) {
    const page = await this.loadPage(ctx, dto.pageId, 'read');
    const props = this.asLike(await this.repo.properties(page.id));

    let view: ViewDto | undefined;
    if (dto.viewId) {
      view = (await this.repo.views(page.id)).find((v) => v.id === dto.viewId);
      if (!view) throw new NotFoundException('View not found');
    }

    const explicitFilter = dto.filter !== undefined;
    const explicitSorts = dto.sorts !== undefined;
    const filter = sanitizeFilter(explicitFilter ? dto.filter : view?.config?.filter, props, !explicitFilter);
    const sorts = sanitizeSorts(explicitSorts ? dto.sorts : view?.config?.sorts, props, !explicitSorts);
    const search = normalizeSearch(dto.search);

    const where = [buildFilterSql(filter, props), buildSearchSql(search, props)].filter(
      (f): f is NonNullable<typeof f> => !!f,
    );
    const limit = dto.limit ?? LIMITS.defaultQueryLimit;
    const offset = dto.offset ?? 0;
    const { items, total } = await this.repo.queryRows(page.id, where, buildOrderBy(sorts, props), limit, offset);
    return {
      items: await this.present(ctx, page, items, new Set(props.map((p) => p.id))),
      total,
      offset,
      limit,
    };
  }

  /** Rows of a database by id, as the caller may see them (the AI chat uses this). */
  async rowsGet(ctx: TablesCtx, dto: RowsIdsDto): Promise<{ items: RowDto[] }> {
    const page = await this.loadPage(ctx, dto.pageId, 'read');
    const items = await this.repo.rowsByIds(page.id, dto.rowIds, { keepOrder: true });
    return { items: await this.present(ctx, page, items) };
  }

  /**
   * If `rowPageId` is the page of a database row and the caller may read that
   * database, return the database page id and the row. Otherwise null.
   */
  async rowOfPage(ctx: TablesCtx, rowPageId: string): Promise<{ databaseId: string; row: RowDto } | null> {
    const link = await this.repo.rowForRowPage(rowPageId);
    if (!link) return null;
    try {
      const { items } = await this.rowsGet(ctx, { pageId: link.pageId, rowIds: [link.id] });
      return items[0] ? { databaseId: link.pageId, row: items[0] } : null;
    } catch {
      return null;
    }
  }

  /** Check every cell of one row against its columns. */
  private checkCells(
    rawCells: unknown,
    props: PropertyLike[],
    rowIndex: number,
    errors: CellError[],
    mode: 'create' | 'update',
  ): CellMap {
    const out: CellMap = {};
    if (rawCells === undefined || rawCells === null) return out;
    if (!isObj(rawCells)) {
      errors.push({ rowIndex, reason: 'cells must be an object of column id to value' });
      return out;
    }
    const byId = new Map(props.map((p) => [p.id, p]));
    for (const [key, raw] of Object.entries(rawCells)) {
      const prop = byId.get(key);
      if (!prop) {
        errors.push({ rowIndex, propertyId: key.slice(0, 40), reason: 'this database has no such column' });
        continue;
      }
      const r = validateCell(prop, raw);
      if (!r.ok) {
        errors.push({ rowIndex, propertyId: key, reason: `${prop.name}: ${r.reason}` });
        continue;
      }
      if (r.value === null) {
        if (mode === 'update') out[key] = null;
      } else {
        out[key] = r.value;
      }
    }
    return out;
  }

  private throwCellErrors(errors: CellError[], what: string): never {
    const first = errors[0];
    const rest = errors.length > 1 ? ` (and ${errors.length - 1} more)` : '';
    const where = first.rowIndex !== undefined ? `${what}[${first.rowIndex}]` : what;
    const col = first.propertyId ? `, column ${first.propertyId}` : '';
    throw new BadRequestException({
      statusCode: 400,
      message: `${where}${col}: ${first.reason}${rest}`,
      error: 'Bad Request',
      errors: errors.slice(0, 50),
    });
  }

  /**
   * Cells of type page must point at live pages the caller can read: in a
   * space they are a member of, and not behind a page restriction.
   */
  private async checkPageCells(
    trx: KyselyTransaction,
    ctx: TablesCtx,
    props: PropertyLike[],
    rows: { cells: CellMap; index: number }[],
  ) {
    const pageProps = new Set(props.filter((p) => p.type === 'page').map((p) => p.id));
    if (!pageProps.size) return;
    const wanted: { id: string; index: number; propertyId: string }[] = [];
    for (const r of rows) {
      for (const [k, v] of Object.entries(r.cells)) {
        if (pageProps.has(k) && v && typeof v === 'object') {
          wanted.push({ id: (v as any).pageId, index: r.index, propertyId: k });
        }
      }
    }
    if (!wanted.length) return;
    const ids = [...new Set(wanted.map((w) => w.id))];
    const pages = (await this.pageRepo.findManyByIds(ids, { trx, workspaceId: ctx.workspace.id })).filter(
      (p) => !p.deletedAt,
    );
    const mySpaces = new Set(await this.spaceMemberRepo.getUserSpaceIds(ctx.user.id, { excludeArchived: true }));
    const inSpace = new Map<string, string[]>();
    for (const p of pages) {
      if (!mySpaces.has(p.spaceId)) continue;
      inSpace.set(p.spaceId, [...(inSpace.get(p.spaceId) ?? []), p.id]);
    }
    const readable = new Set<string>();
    for (const [spaceId, pageIds] of inSpace) {
      for (const id of await this.pagePermissionRepo.filterAccessiblePageIds({ pageIds, userId: ctx.user.id, spaceId })) {
        readable.add(id);
      }
    }
    const errors = wanted
      .filter((w) => !readable.has(w.id))
      .map((w) => ({ rowIndex: w.index, propertyId: w.propertyId, reason: 'that page does not exist or you cannot read it' }));
    if (errors.length) this.throwCellErrors(errors, 'rows');
  }

  /** Check row page links: same space, readable, not used by another row. */
  private async checkRowPageLinks(
    trx: KyselyTransaction,
    ctx: TablesCtx,
    page: Page,
    links: { rowPageId: string; index: number; rowId?: string }[],
    what: string,
  ) {
    if (!links.length) return;
    const errors: CellError[] = [];
    const seen = new Set<string>();
    for (const l of links) {
      if (!UUID_RE.test(l.rowPageId)) {
        errors.push({ rowIndex: l.index, reason: 'rowPageId must be a page uuid' });
      } else if (l.rowPageId.toLowerCase() === page.id) {
        errors.push({ rowIndex: l.index, reason: 'rowPageId cannot be the database page itself' });
      } else if (seen.has(l.rowPageId.toLowerCase())) {
        errors.push({ rowIndex: l.index, reason: 'rowPageId is used by two rows in this request' });
      }
      seen.add(l.rowPageId.toLowerCase());
    }
    if (errors.length) this.throwCellErrors(errors, what);

    const ids = links.map((l) => l.rowPageId.toLowerCase());
    const pages = await this.pageRepo.findManyByIds(ids, { trx, workspaceId: ctx.workspace.id });
    const live = new Map(pages.filter((p) => !p.deletedAt && p.spaceId === page.spaceId).map((p) => [p.id, p]));
    const readable = new Set(
      await this.pagePermissionRepo.filterAccessiblePageIds({
        pageIds: [...live.keys()],
        userId: ctx.user.id,
        spaceId: page.spaceId,
      }),
    );
    const taken = await this.repo.pagesLinkedElsewhere(trx, ids);
    for (const l of links) {
      const id = l.rowPageId.toLowerCase();
      if (!live.has(id) || !readable.has(id)) {
        errors.push({ rowIndex: l.index, reason: 'rowPageId is not a page in this database\'s space' });
      } else if (taken.has(id) && taken.get(id) !== l.rowId) {
        errors.push({ rowIndex: l.index, reason: 'that page is already the page of another row' });
      }
    }
    if (errors.length) this.throwCellErrors(errors, what);
  }

  async rowsCreate(ctx: TablesCtx, dto: RowsCreateDto): Promise<{ items: RowDto[] }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    if (!dto.rows.length) return { items: [] };

    // The lock comes first so the columns read below cannot change under the
    // validation (a column edit takes the same lock).
    const { ids, liveIds, names } = await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const props = this.asLike(await this.repo.properties(page.id, trx));

      const errors: CellError[] = [];
      const rows = dto.rows.map((r, i) => {
        if (!isObj(r)) {
          errors.push({ rowIndex: i, reason: 'each row must be an object like { cells, rowPageId }' });
          return { cells: {} as CellMap, rowPageId: undefined as string | undefined, index: i };
        }
        const extra = Object.keys(r).filter((k) => k !== 'cells' && k !== 'rowPageId');
        if (extra.length) errors.push({ rowIndex: i, reason: `unknown field "${extra[0].slice(0, 40)}"` });
        if (r.rowPageId !== undefined && r.rowPageId !== null && typeof r.rowPageId !== 'string') {
          errors.push({ rowIndex: i, reason: 'rowPageId must be a page uuid' });
        }
        return {
          cells: this.checkCells(r.cells, props, i, errors, 'create'),
          rowPageId: typeof r.rowPageId === 'string' ? r.rowPageId : undefined,
          index: i,
        };
      });
      if (errors.length) this.throwCellErrors(errors, 'rows');

      await this.checkPageCells(trx, ctx, props, rows);
      await this.checkRowPageLinks(
        trx,
        ctx,
        page,
        rows.filter((r) => r.rowPageId).map((r) => ({ rowPageId: r.rowPageId!, index: r.index })),
        'rows',
      );

      let before: string | null;
      let after: string | null = null;
      if (dto.afterRowId) {
        const n = await this.repo.rowNeighbours(trx, page.id, dto.afterRowId);
        if (!n) throw new NotFoundException('The row to insert after was not found');
        before = n.before;
        after = n.after;
      } else if (dto.afterRowId === null) {
        before = null;
        after = await this.repo.firstRowPosition(trx, page.id);
      } else {
        before = await this.repo.lastRowPosition(trx, page.id);
      }
      const positions = betweenN(before, after, rows.length);
      const created = await this.repo.insertRows(
        trx,
        page.id,
        ctx.workspace.id,
        ctx.user.id,
        rows.map((r, i) => ({
          cells: r.cells,
          position: positions[i],
          boswellPageId: r.rowPageId ? r.rowPageId.toLowerCase() : null,
        })),
      );
      await this.repo.touchPage(trx, page.id);
      const nameOf = (id: string) => props.find((p) => p.id === id)?.name;
      return {
        ids: created,
        liveIds: new Set(props.map((p) => p.id)),
        names: rows.map((r) => Object.keys(r.cells).map(nameOf).filter((n): n is string => !!n)),
      };
    });
    this.noteRows(ctx, page, 'row.created', ids.map((id, i) => ({ rowId: id, columns: names[i] })));
    const items = await this.repo.rowsByIds(page.id, ids, { keepOrder: true });
    return { items: await this.present(ctx, page, items, liveIds) };
  }

  async rowsUpdate(ctx: TablesCtx, dto: RowsUpdateDto): Promise<{ items: RowDto[] }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    if (!dto.updates.length) return { items: [] };

    const { rowIds, liveIds, names } = await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const props = this.asLike(await this.repo.properties(page.id, trx));

      const errors: CellError[] = [];
      const seen = new Set<string>();
      const updates = dto.updates.map((u, i) => {
        if (!isObj(u) || typeof u.rowId !== 'string' || !UUID_RE.test(u.rowId)) {
          errors.push({ rowIndex: i, reason: 'each update needs a rowId' });
          return { rowId: '', patch: {} as CellMap, rowPageId: undefined as string | null | undefined, index: i };
        }
        const extra = Object.keys(u).filter((k) => !['rowId', 'cells', 'rowPageId'].includes(k));
        if (extra.length) errors.push({ rowIndex: i, reason: `unknown field "${extra[0].slice(0, 40)}"` });
        const rowId = u.rowId.toLowerCase();
        if (seen.has(rowId)) errors.push({ rowIndex: i, reason: 'this row appears twice in the request' });
        seen.add(rowId);
        if (u.rowPageId !== undefined && u.rowPageId !== null && typeof u.rowPageId !== 'string') {
          errors.push({ rowIndex: i, reason: 'rowPageId must be a page uuid or null' });
        }
        return {
          rowId,
          patch: this.checkCells(u.cells, props, i, errors, 'update'),
          rowPageId: u.rowPageId as string | null | undefined,
          index: i,
        };
      });
      if (errors.length) this.throwCellErrors(errors, 'updates');

      const alive = await this.repo.aliveRowIds(trx, page.id, updates.map((u) => u.rowId));
      const missing = updates.find((u) => !alive.has(u.rowId));
      if (missing) {
        throw new NotFoundException({
          statusCode: 404,
          message: `updates[${missing.index}]: row not found`,
          error: 'Not Found',
          errors: [{ rowIndex: missing.index, reason: 'row not found' }],
        });
      }
      await this.checkPageCells(
        trx,
        ctx,
        props,
        updates.map((u) => ({
          index: u.index,
          cells: Object.fromEntries(Object.entries(u.patch).filter(([, v]) => v !== null)),
        })),
      );
      await this.checkRowPageLinks(
        trx,
        ctx,
        page,
        updates
          .filter((u) => typeof u.rowPageId === 'string')
          .map((u) => ({ rowPageId: u.rowPageId as string, index: u.index, rowId: u.rowId })),
        'updates',
      );
      await this.repo.updateRows(
        trx,
        page.id,
        ctx.user.id,
        updates.map((u) => ({
          id: u.rowId,
          patch: u.patch,
          setLink: u.rowPageId !== undefined,
          boswellPageId: typeof u.rowPageId === 'string' ? u.rowPageId.toLowerCase() : null,
        })),
      );
      await this.repo.touchPage(trx, page.id);
      const nameOf = (id: string) => props.find((p) => p.id === id)?.name;
      return {
        rowIds: updates.map((u) => u.rowId),
        liveIds: new Set(props.map((p) => p.id)),
        names: updates.map((u) => Object.keys(u.patch).map(nameOf).filter((n): n is string => !!n)),
      };
    });
    this.noteRows(ctx, page, 'row.updated', rowIds.map((id, i) => ({ rowId: id, columns: names[i] })));
    const items = await this.repo.rowsByIds(page.id, rowIds, { keepOrder: true });
    return { items: await this.present(ctx, page, items, liveIds) };
  }

  async rowsDelete(ctx: TablesCtx, dto: RowsIdsDto): Promise<{ ok: true }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.setRowDeleted(trx, page.id, dto.rowIds, true);
      await this.repo.touchPage(trx, page.id);
    });
    this.noteRows(ctx, page, 'row.deleted', dto.rowIds.map((rowId) => ({ rowId })));
    return { ok: true };
  }

  async rowsRestore(ctx: TablesCtx, dto: RowsIdsDto): Promise<{ items: RowDto[] }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.setRowDeleted(trx, page.id, dto.rowIds, false);
      await this.repo.touchPage(trx, page.id);
    });
    this.noteRows(ctx, page, 'row.restored', dto.rowIds.map((rowId) => ({ rowId })));
    const items = await this.repo.rowsByIds(page.id, dto.rowIds, { keepOrder: true });
    return { items: await this.present(ctx, page, items) };
  }

  async rowsReorder(ctx: TablesCtx, dto: RowsReorderDto): Promise<RowDto> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    const afterRowId = dto.afterRowId ?? null;
    if (afterRowId === dto.rowId) throw new BadRequestException('A row cannot be placed after itself');
    await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const alive = await this.repo.aliveRowIds(trx, page.id, afterRowId ? [dto.rowId, afterRowId] : [dto.rowId]);
      if (!alive.has(dto.rowId)) throw new NotFoundException('Row not found');
      if (afterRowId && !alive.has(afterRowId)) throw new NotFoundException('The row to place after was not found');
      let position: string;
      if (afterRowId === null) {
        position = between(null, await this.repo.firstRowPosition(trx, page.id, dto.rowId));
      } else {
        const n = (await this.repo.rowNeighbours(trx, page.id, afterRowId, dto.rowId))!;
        position = between(n.before, n.after);
      }
      await this.repo.setRowPosition(trx, page.id, dto.rowId, position);
      await this.repo.touchPage(trx, page.id);
    });
    const [row] = await this.present(ctx, page, await this.repo.rowsByIds(page.id, [dto.rowId]));
    return row;
  }

  async rowPage(ctx: TablesCtx, dto: RowPageDto): Promise<RowDto> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    await this.repo.db.transaction().execute(async (trx) => {
      const row = await this.repo.lockRow(trx, page.id, dto.rowId);
      if (!row) throw new NotFoundException('Row not found');
      if (row.boswellPageId) return;

      const props = await this.repo.properties(page.id, trx);
      const primary = props.find((p) => p.isPrimary);
      const raw = primary ? row.cells[primary.id] : undefined;
      const title = typeof raw === 'string' ? raw.slice(0, 250) : '';

      const created = await this.pageService.create(
        ctx.user.id,
        ctx.workspace.id,
        { spaceId: page.spaceId, parentPageId: page.id, title: title || undefined } as any,
        trx,
      );
      await this.repo.linkRowPage(trx, page.id, row.id, created.id);
      await this.repo.touchPage(trx, page.id);
    });
    const [row] = await this.present(ctx, page, await this.repo.rowsByIds(page.id, [dto.rowId]));
    return row;
  }

  // ------------------------------------------------------------------- views

  async viewCreate(ctx: TablesCtx, dto: ViewCreateDto): Promise<ViewDto> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    const name = cleanName(dto.name, 'A view');
    const props = this.asLike(await this.repo.properties(page.id));
    const config = sanitizeViewConfig(dto.config, props);
    return this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const views = await this.repo.views(page.id, trx);
      if (views.length >= LIMITS.maxViews) {
        throw new BadRequestException(`At most ${LIMITS.maxViews} views are allowed`);
      }
      return this.repo.insertView(trx, {
        pageId: page.id,
        workspaceId: ctx.workspace.id,
        creatorId: ctx.user.id,
        name,
        type: dto.type,
        position: between(views[views.length - 1]?.position ?? null, null),
        config,
      });
    });
  }

  async viewUpdate(ctx: TablesCtx, dto: ViewUpdateDto): Promise<ViewDto> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    const name = dto.name !== undefined ? cleanName(dto.name, 'A view') : undefined;
    const props = this.asLike(await this.repo.properties(page.id));
    const config = dto.config !== undefined ? sanitizeViewConfig(dto.config, props) : undefined;
    return this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const views = await this.repo.views(page.id, trx);
      const view = views.find((v) => v.id === dto.viewId);
      if (!view) throw new NotFoundException('View not found');
      if (dto.afterViewId === view.id) throw new BadRequestException('A view cannot be placed after itself');
      const position = await this.positionAfter(views, dto.afterViewId, 'The view', view.id);
      return this.repo.updateView(trx, page.id, view.id, { name, config, position });
    });
  }

  async viewDelete(ctx: TablesCtx, dto: ViewDeleteDto): Promise<{ ok: true }> {
    const page = await this.loadPage(ctx, dto.pageId, 'write');
    await this.repo.db.transaction().execute(async (trx) => {
      await this.repo.lockPage(trx, page.id);
      const views = await this.repo.views(page.id, trx);
      if (!views.some((v) => v.id === dto.viewId)) throw new NotFoundException('View not found');
      if (views.length <= 1) throw new BadRequestException('The last view cannot be deleted');
      await this.repo.deleteView(trx, page.id, dto.viewId);
    });
    return { ok: true };
  }
}
