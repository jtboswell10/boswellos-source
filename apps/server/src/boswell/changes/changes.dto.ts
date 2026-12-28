// BoswellOS connectors (AGPL-3.0). Request bodies for the change feed and
// watches. Only the outer shape is checked here; kinds and watch fields are
// checked by the services.
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ChangesListDto {
  @IsOptional() @IsInt() @Min(0) sinceSeq?: number;
  @IsOptional() @IsInt() @Min(1) @Max(200) limit?: number;
  /** A space id or slug. */
  @IsOptional() @IsString() @MaxLength(100) space?: string;
  @IsOptional() @IsUUID() pageId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) kinds?: string[];
}

export class WatchSetDto {
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() targetPageId: string;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) kinds?: string[];
  @IsString() @MaxLength(2000) instruction: string;
  @IsString() @MaxLength(20) actor: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class WatchIdDto {
  @IsUUID() id: string;
}

export class WatchAckDto {
  @IsUUID() id: string;
  @IsInt() @Min(0) seq: number;
}
