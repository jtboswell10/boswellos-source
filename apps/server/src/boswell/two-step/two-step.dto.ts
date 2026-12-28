// BoswellOS two-step sign-in (AGPL-3.0).
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class PasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}

export class CodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code: string;
}

export class PasswordAndCodeDto extends CodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}
