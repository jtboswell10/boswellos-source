import { Section, Text } from '../components';
import * as React from 'react';
import { content, paragraph } from '../css/styles';
import { EmailButton, MailBody } from '../partials/partials';

interface Props {
  inviterName: string;
  pageTitle: string;
  // "read it", "read it and leave comments" or "read it and make changes"
  canDo: string;
  link: string;
  email: string;
}

export const GuestInvitationEmail = ({
  inviterName,
  pageTitle,
  canDo,
  link,
  email,
}: Props) => {
  return (
    <MailBody>
      <Section style={content}>
        <Text style={paragraph}>
          {`${inviterName} shared the page "${pageTitle}" with you on BoswellOS.`}
        </Text>
        <Text style={paragraph}>
          {`You can ${canDo}. We'll email you a 6-digit code to confirm it's you when you open it.`}
        </Text>
      </Section>
      <EmailButton href={link} noTrack>
        Open the page
      </EmailButton>
      <Section style={content}>
        <Text style={paragraph}>
          {`This link is for ${email}. If you weren't expecting it, you can ignore this email.`}
        </Text>
      </Section>
    </MailBody>
  );
};

export default GuestInvitationEmail;
