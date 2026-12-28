// BoswellOS two-step sign-in (AGPL-3.0). A plain notice: never a code or a secret.
import { Section, Text } from '../components';
import * as React from 'react';
import { content, paragraph } from '../css/styles';
import { MailBody } from '../partials/partials';

interface Props {
  username?: string;
  message: string;
}

export const TwoStepNoticeEmail = ({ username, message }: Props) => {
  return (
    <MailBody>
      <Section style={content}>
        <Text style={paragraph}>Hi {username},</Text>
        <Text style={paragraph}>{message}</Text>
      </Section>
    </MailBody>
  );
};

export default TwoStepNoticeEmail;
