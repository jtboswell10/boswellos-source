// BoswellOS two-step sign-in (AGPL-3.0).
// Five signed-in routes (session only: an API key can never change them) and
// `verify`, which is public and needs the pending-sign-in cookie.
import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { ALL_NAMED_THROTTLERS_SKIPPED, AUTH_THROTTLER } from '../../integrations/throttle/throttler-names';
import { TWO_STEP_COOKIE } from './two-step.constants';
import { clearTwoStepCookie } from './two-step.cookie';
import { CodeDto, PasswordAndCodeDto, PasswordDto } from './two-step.dto';
import { TwoStepService } from './two-step.service';

// The `auth` throttler applies to every route here except the status line.
@SkipThrottle({ ...ALL_NAMED_THROTTLERS_SKIPPED, [AUTH_THROTTLER]: false })
@UseGuards(ThrottlerGuard)
@Controller('two-step')
export class TwoStepController {
  constructor(
    private readonly twoStep: TwoStepService,
    private readonly env: EnvironmentService,
  ) {}

  @SkipThrottle({ [AUTH_THROTTLER]: true })
  @UseGuards(JwtAuthGuard)
  @RequireSessionAuth()
  @HttpCode(HttpStatus.OK)
  @Post('status')
  status(@AuthUser() user: User) {
    return this.twoStep.status(user);
  }

  @UseGuards(JwtAuthGuard)
  @RequireSessionAuth()
  @HttpCode(HttpStatus.OK)
  @Post('start')
  start(@AuthUser() user: User, @Body() dto: PasswordDto) {
    return this.twoStep.start(user, dto.password);
  }

  @UseGuards(JwtAuthGuard)
  @RequireSessionAuth()
  @HttpCode(HttpStatus.OK)
  @Post('enable')
  enable(@AuthUser() user: User, @Body() dto: CodeDto, @Req() req: FastifyRequest) {
    return this.twoStep.enable(user, dto.code, (req.raw as any).sessionId);
  }

  @UseGuards(JwtAuthGuard)
  @RequireSessionAuth()
  @HttpCode(HttpStatus.OK)
  @Post('recovery-codes')
  recoveryCodes(@AuthUser() user: User, @Body() dto: PasswordAndCodeDto) {
    return this.twoStep.replaceRecoveryCodes(user, dto.password, dto.code);
  }

  @UseGuards(JwtAuthGuard)
  @RequireSessionAuth()
  @HttpCode(HttpStatus.OK)
  @Post('disable')
  disable(@AuthUser() user: User, @Body() dto: PasswordAndCodeDto) {
    return this.twoStep.disable(user, dto.password, dto.code);
  }

  @HttpCode(HttpStatus.OK)
  @Post('verify')
  async verify(
    @AuthWorkspace() workspace: Workspace,
    @Body() dto: CodeDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const authToken = await this.twoStep.verify(workspace, (req as any).cookies?.[TWO_STEP_COOKIE], dto.code);
    res.setCookie('authToken', authToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      expires: this.env.getCookieExpiresIn(),
      secure: this.env.isHttps(),
    });
    clearTwoStepCookie(res);
  }
}
