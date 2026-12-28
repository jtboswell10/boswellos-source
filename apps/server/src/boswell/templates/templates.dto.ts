// BoswellOS page templates (AGPL-3.0).
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 500;
export const TEMPLATES_PER_WORKSPACE = 500;

export class ListTemplatesDto {
  @IsOptional()
  @IsUUID()
  spaceId?: string;
}

// A starter id is "starter:<name>", so ids are plain strings here.
export class TemplateIdDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  templateId: string;
}

export class SavePageTemplateDto {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @MaxLength(TITLE_MAX)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string;

  // null means the whole workspace
  @ValidateIf((o) => o.spaceId !== null)
  @IsUUID()
  spaceId: string | null;
}

export class UpdateTemplateDto extends TemplateIdDto {
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  icon?: string;
}

export class ReplaceTemplateDto extends TemplateIdDto {
  @IsString()
  @IsNotEmpty()
  pageId: string;
}

export class UseTemplateDto extends TemplateIdDto {
  @IsUUID()
  spaceId: string;

  @IsOptional()
  @IsString()
  parentPageId?: string;
}

export class ApplyTemplateDto extends TemplateIdDto {
  @IsString()
  @IsNotEmpty()
  pageId: string;
}
