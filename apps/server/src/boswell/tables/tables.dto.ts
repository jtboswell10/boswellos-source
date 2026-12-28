// BoswellOS databases (AGPL-3.0).
// Request bodies. Only the outer shape is checked here (the app's global
// ValidationPipe strips unknown keys); cells, filters and type options are
// checked deeply, with row and column in the message, by the service.
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { LIMITS, VIEW_TYPES, ViewType } from './tables.types';

export class TableListDto {
  @IsOptional()
  @IsUUID()
  spaceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;
}

export class TablePageDto {
  /** The page uuid or its slug id. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  pageId: string;
}

export class TableCreateDto {
  @IsUUID()
  spaceId: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  parentPageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  icon?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIMITS.maxProperties)
  properties?: any[];
}

export class PropertyCreateDto extends TablePageDto {
  @IsString()
  @MaxLength(500)
  name: string;

  @IsString()
  @MaxLength(30)
  type: string;

  @IsOptional()
  @IsObject()
  typeOptions?: Record<string, any>;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  afterPropertyId?: string;
}

export class PropertyUpdateDto extends TablePageDto {
  @IsString()
  @MaxLength(32)
  propertyId: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  type?: string;

  @IsOptional()
  @IsObject()
  typeOptions?: Record<string, any>;

  /** null puts the column first. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(32)
  afterPropertyId?: string | null;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class PropertyDeleteDto extends TablePageDto {
  @IsString()
  @MaxLength(32)
  propertyId: string;
}

export class RowsQueryDto extends TablePageDto {
  @IsOptional()
  @IsUUID()
  viewId?: string;

  // filter: object or null, sorts: array or null; deep checks in the builder.
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsObject()
  filter?: Record<string, any> | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsArray()
  @ArrayMaxSize(20)
  sorts?: any[] | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  search?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxQueryLimit)
  limit?: number;
}

export class RowsCreateDto extends TablePageDto {
  @IsArray()
  @ArrayMaxSize(LIMITS.maxRowsPerCall)
  rows: any[];

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  afterRowId?: string | null;
}

export class RowsUpdateDto extends TablePageDto {
  @IsArray()
  @ArrayMaxSize(LIMITS.maxRowsPerCall)
  updates: any[];
}

export class RowsIdsDto extends TablePageDto {
  @IsArray()
  @ArrayMaxSize(LIMITS.maxRowsPerCall)
  @IsUUID('all', { each: true })
  rowIds: string[];
}

export class RowsReorderDto extends TablePageDto {
  @IsUUID()
  rowId: string;

  /** null puts the row first. */
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsUUID()
  afterRowId: string | null;
}

export class RowPageDto extends TablePageDto {
  @IsUUID()
  rowId: string;
}

export class ViewCreateDto extends TablePageDto {
  @IsOptional()
  @IsIn(VIEW_TYPES)
  type?: ViewType;

  @IsString()
  @MaxLength(500)
  name: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;
}

export class ViewUpdateDto extends TablePageDto {
  @IsUUID()
  viewId: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  name?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  /** null puts the view first. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  afterViewId?: string | null;
}

export class ViewDeleteDto extends TablePageDto {
  @IsUUID()
  viewId: string;
}
