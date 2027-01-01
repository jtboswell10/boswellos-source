// BoswellOS layout (AGPL-3.0).
import { ArrayMaxSize, IsArray, IsBoolean, IsUUID, ValidateIf } from 'class-validator';

// Left out means "don't change it"; null is refused, not treated as left out.
const IfSent = () => ValidateIf((_, value) => value !== undefined);

export class UpdateLayoutDto {
  @IfSent()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  pinned?: string[];

  @IfSent()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  hidden?: string[];

  @IfSent()
  @IsBoolean()
  welcomeDismissed?: boolean;
}

export class StartPageDto {
  // null clears it. Leaving it out is an error, so a typo can't clear it.
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  pageId: string | null;
}
