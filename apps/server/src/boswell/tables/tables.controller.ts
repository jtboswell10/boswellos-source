// BoswellOS databases (AGPL-3.0). HTTP routes under /api/tables.
// Every route is a POST. Reads need the right to read the page, writes the
// right to edit it (checked in the service the way the page routes do).
import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OAuthScope } from '../../common/decorators/oauth-scope.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { TablesCtx, TablesService } from './tables.service';
import { TablesReadyGuard } from './tables-ready.guard';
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
  TablePageDto,
  ViewCreateDto,
  ViewDeleteDto,
  ViewUpdateDto,
} from './tables.dto';

/** False for a read-only API key or OAuth token. */
export function callerCanWrite(auth: any): boolean {
  if (!auth) return false;
  if (auth.authType === JwtType.API_KEY) return (auth.apiKey?.scopes ?? []).includes('write');
  if (auth.oauth) return (auth.oauth.scopes ?? []).includes('write');
  return true;
}

@UseGuards(JwtAuthGuard, TablesReadyGuard)
@Controller('tables')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  private ctx(req: any, user: User, workspace: Workspace): TablesCtx {
    return { user, workspace, canWrite: callerCanWrite(req?.user), isBotKey: req?.user?.authType === JwtType.API_KEY };
  }

  @HttpCode(HttpStatus.OK)
  @Post('list')
  @OAuthScope('read')
  list(@Body() dto: TableListDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.list(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('create')
  @OAuthScope('write')
  create(@Body() dto: TableCreateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.create(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('info')
  @OAuthScope('read')
  info(@Body() dto: TablePageDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.info(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('properties/create')
  @OAuthScope('write')
  propertyCreate(@Body() dto: PropertyCreateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.propertyCreate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('properties/update')
  @OAuthScope('write')
  propertyUpdate(@Body() dto: PropertyUpdateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.propertyUpdate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('properties/delete')
  @OAuthScope('write')
  propertyDelete(@Body() dto: PropertyDeleteDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.propertyDelete(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/query')
  @OAuthScope('read')
  rowsQuery(@Body() dto: RowsQueryDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsQuery(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/create')
  @OAuthScope('write')
  rowsCreate(@Body() dto: RowsCreateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsCreate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/update')
  @OAuthScope('write')
  rowsUpdate(@Body() dto: RowsUpdateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsUpdate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/delete')
  @OAuthScope('write')
  rowsDelete(@Body() dto: RowsIdsDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsDelete(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/restore')
  @OAuthScope('write')
  rowsRestore(@Body() dto: RowsIdsDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsRestore(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/reorder')
  @OAuthScope('write')
  rowsReorder(@Body() dto: RowsReorderDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowsReorder(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('rows/page')
  @OAuthScope('write')
  rowPage(@Body() dto: RowPageDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.rowPage(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('views/create')
  @OAuthScope('write')
  viewCreate(@Body() dto: ViewCreateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.viewCreate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('views/update')
  @OAuthScope('write')
  viewUpdate(@Body() dto: ViewUpdateDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.viewUpdate(this.ctx(req, user, ws), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('views/delete')
  @OAuthScope('write')
  viewDelete(@Body() dto: ViewDeleteDto, @Req() req: any, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.tables.viewDelete(this.ctx(req, user, ws), dto);
  }
}
