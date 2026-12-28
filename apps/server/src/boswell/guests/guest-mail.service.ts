// BoswellOS page sharing (AGPL-3.0).
// The two guest emails. Sent straight away (not through the queue) so a code
// or a private link is never written to Redis. Nothing here logs a body,
// a code or a link.
import { Injectable, Logger } from '@nestjs/common';
import { MailService } from '../../integrations/mail/mail.service';
import GuestInvitationEmail from '@docmost/transactional/emails/guest-invitation-email';
import GuestCodeEmail from '@docmost/transactional/emails/guest-code-email';
import { cleanName } from './guest.crypto';
import { GuestRole } from './guest.constants';

export function whatTheyCanDo(role: GuestRole): string {
  if (role === 'edit') return 'read it and make changes';
  if (role === 'comment') return 'read it and leave comments';
  return 'read it';
}

@Injectable()
export class GuestMailService {
  private readonly logger = new Logger(GuestMailService.name);

  constructor(private readonly mail: MailService) {}

  async sendInvitation(a: {
    to: string;
    inviterName: string;
    pageTitle: string | null;
    role: GuestRole;
    link: string;
  }): Promise<boolean> {
    const inviter = cleanName(a.inviterName, 80) || 'Someone';
    const title = cleanName(a.pageTitle ?? '', 200) || 'Untitled';
    try {
      await this.mail.sendEmail({
        to: a.to,
        subject: `${inviter} shared a page with you on BoswellOS`,
        template: GuestInvitationEmail({
          inviterName: inviter,
          pageTitle: title,
          canDo: whatTheyCanDo(a.role),
          link: a.link,
          email: a.to,
        }),
        sensitive: true,
      });
      return true;
    } catch {
      this.logger.warn('Could not send a guest invitation');
      return false;
    }
  }

  async sendCode(to: string, code: string): Promise<boolean> {
    try {
      await this.mail.sendEmail({
        to,
        subject: `Your BoswellOS code is ${code}`,
        template: GuestCodeEmail({ code }),
        sensitive: true,
      });
      return true;
    } catch {
      this.logger.warn('Could not send a guest code');
      return false;
    }
  }
}
