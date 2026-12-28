// BoswellOS page sharing (AGPL-3.0).
import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { GUEST_ROLES, GuestRole } from './guest.constants';

export class PageIdDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  pageId: string;
}

export class AddGuestDto extends PageIdDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  contact: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsIn(GUEST_ROLES)
  role: GuestRole;

  @IsBoolean()
  sendEmail: boolean;
}

export class GrantIdDto {
  @IsUUID()
  grantId: string;
}

export class UpdateGuestDto extends GrantIdDto {
  @IsIn(GUEST_ROLES)
  role: GuestRole;
}

export class ContactsQueryDto {
  @IsString()
  @MaxLength(200)
  query: string;
}

export class GuestKeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  key: string;
}

export class GuestVerifyDto extends GuestKeyDto {
  @IsString()
  @MaxLength(20)
  code: string;
}

export class GuestCommentCreateDto {
  // a JSON string like the staff route, or the document itself
  @IsNotEmpty()
  content: any;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  parentCommentId?: string;
}
