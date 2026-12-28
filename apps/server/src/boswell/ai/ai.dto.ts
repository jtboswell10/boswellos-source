// BoswellOS AI panel (AGPL-3.0).
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { AiModelKey } from './ai-pricing.config';
import {
  MAX_WRITE_TEXT_CHARS,
  WRITE_ACTIONS,
  WRITE_TONES,
  type WriteAction,
  type WriteTone,
} from './ai-write.prompts';

export class SendMessageDto {
  @IsOptional()
  @IsUUID()
  chatId?: string;

  @IsString()
  @MaxLength(20_000)
  message: string;

  @IsOptional()
  @IsIn(['haiku', 'sonnet'])
  model?: AiModelKey;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  pageId?: string;

  @IsOptional()
  @IsIn(['summarize'])
  quickAction?: 'summarize';
}

export class ChatIdDto {
  @IsUUID()
  chatId: string;
}

export class ResolveActionDto {
  @IsUUID()
  messageId: string;

  @IsUUID()
  actionId: string;

  @IsIn(['confirm', 'dismiss', 'undo'])
  decision: 'confirm' | 'dismiss' | 'undo';
}

export class UpdateAiSettingsDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000)
  orgMonthlyCapUsd?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000)
  defaultUserCapUsd?: number;
}

export class UserCapDto {
  @IsUUID()
  userId: string;

  // Omit or null to go back to the default.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(10_000)
  monthlyCapUsd?: number | null;
}

export class WriteDto {
  @IsIn(WRITE_ACTIONS as unknown as string[])
  action: WriteAction;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITE_TEXT_CHARS)
  text?: string;

  // Text just before the cursor when writing new content.
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  context?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instruction?: string;

  @IsOptional()
  @IsIn(WRITE_TONES as unknown as string[])
  tone?: WriteTone;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  pageId?: string;

  @IsOptional()
  @IsIn(['haiku', 'sonnet'])
  model?: AiModelKey;
}
