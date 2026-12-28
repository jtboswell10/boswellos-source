import { Section, Text } from '../components';
import * as React from 'react';
import { content, paragraph } from '../css/styles';
import { MailBody } from '../partials/partials';

interface Props {
  code: string;
}

export const GuestCodeEmail = ({ code }: Props) => {
  return (
    <MailBody>
      <Section style={content}>
        <Text style={paragraph}>
          {`Your code is ${code}. It works once and expires in 10 minutes.`}
        </Text>
        <Text style={paragraph}>
          If you didn't ask for it, you can ignore this email.
        </Text>
      </Section>
    </MailBody>
  );
};

export default GuestCodeEmail;
