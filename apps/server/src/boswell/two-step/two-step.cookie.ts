// BoswellOS two-step sign-in (AGPL-3.0).
import { FastifyReply } from 'fastify';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import {
  TWO_STEP_COOKIE,
  TWO_STEP_COOKIE_MAX_AGE_MS,
  TWO_STEP_COOKIE_PATH,
} from './two-step.constants';

/** The pending sign-in. Only the two-step routes ever see it, and it is not an authToken. */
export function setTwoStepCookie(res: FastifyReply, token: string, env: EnvironmentService) {
  res.setCookie(TWO_STEP_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: TWO_STEP_COOKIE_PATH,
    expires: new Date(Date.now() + TWO_STEP_COOKIE_MAX_AGE_MS),
    secure: env.isHttps(),
  });
}

export function clearTwoStepCookie(res: FastifyReply) {
  res.clearCookie(TWO_STEP_COOKIE, { path: TWO_STEP_COOKIE_PATH });
}
