// BoswellOS page sharing (AGPL-3.0).
import { renderToStaticMarkup } from 'react-dom/server';

// the mail renderer needs an ES-module loader that jest does not run with, so render the element directly
const html = (el: any) => renderToStaticMarkup(el);
const plain = (el: any) => html(el).replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
import { GuestMailService, whatTheyCanDo } from './guest-mail.service';

function setup(fail = false) {
  const sent: any[] = [];
  const mail = {
    sendEmail: jest.fn(async (m: any) => {
      if (fail) throw new Error('smtp down with secret 123456');
      sent.push(m);
    }),
  };
  return { svc: new GuestMailService(mail as any), sent, mail };
}

describe('guest invitation email', () => {
  it('uses the agreed subject, without the page title', async () => {
    const { svc, sent } = setup();
    await svc.sendInvitation({ to: 'jane@example.com', inviterName: 'Alex', pageTitle: 'Board plan', role: 'view', link: 'https://os.example.com/guest/g/k' });
    expect(sent[0].subject).toBe('Alex shared a page with you on BoswellOS');
    expect(sent[0].subject).not.toContain('Board plan');
    expect(sent[0].to).toBe('jane@example.com');
  });

  it('uses the agreed words for each role', async () => {
    const roles = [
      ['view', 'read it'],
      ['comment', 'read it and leave comments'],
      ['edit', 'read it and make changes'],
    ] as const;
    for (const [role, canDo] of roles) {
      expect(whatTheyCanDo(role)).toBe(canDo);
      const { svc, sent } = setup();
      await svc.sendInvitation({ to: 'jane@example.com', inviterName: 'Alex', pageTitle: 'Board plan', role, link: 'https://os.example.com/guest/g/k' });
      const text = plain(sent[0].template);
      expect(text).toContain('Alex shared the page "Board plan" with you on BoswellOS.');
      expect(text).toContain(`You can ${canDo}. We'll email you a 6-digit code to confirm it's you when you open it.`);
      expect(text).toContain('Open the page');
      expect(text).toContain("This link is for jane@example.com. If you weren't expecting it, you can ignore this email.");
      expect(html(sent[0].template)).toContain('https://os.example.com/guest/g/k');
    }
  });

  it('keeps line breaks and control characters out of the subject', async () => {
    const { svc, sent } = setup();
    await svc.sendInvitation({ to: 'jane@example.com', inviterName: 'Alex\r\nBcc: evil@x.com\u0000', pageTitle: 't', role: 'view', link: 'l' });
    expect(/[\r\n]/.test(sent[0].subject) || sent[0].subject.includes(String.fromCharCode(0))).toBe(false);
    expect(sent[0].subject).toBe('Alex Bcc: evil@x.com shared a page with you on BoswellOS');
  });

  it('escapes the page title in the html', async () => {
    const { svc, sent } = setup();
    await svc.sendInvitation({ to: 'jane@example.com', inviterName: 'J', pageTitle: '<script>alert(1)</script>', role: 'view', link: 'l' });
    expect(html(sent[0].template)).not.toContain('<script>alert(1)</script>');
  });

  it('is marked sensitive so no driver logs it, and goes out directly, not through the queue', async () => {
    const { svc, sent, mail } = setup();
    await svc.sendInvitation({ to: 'a@b.co', inviterName: 'J', pageTitle: 't', role: 'view', link: 'l' });
    expect(sent[0].sensitive).toBe(true);
    expect(mail).not.toHaveProperty('sendToQueue');
  });
});

describe('guest code email', () => {
  it('uses the agreed subject and words', async () => {
    const { svc, sent } = setup();
    await svc.sendCode('jane@example.com', '048213');
    expect(sent[0].subject).toBe('Your BoswellOS code is 048213');
    const text = plain(sent[0].template);
    expect(text).toContain('Your code is 048213. It works once and expires in 10 minutes.');
    expect(text).toContain("If you didn't ask for it, you can ignore this email.");
    expect(sent[0].sensitive).toBe(true);
  });

  it('reports failure without writing the code anywhere', async () => {
    const { svc } = setup(true);
    const spy = jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    expect(await svc.sendCode('jane@example.com', '123456')).toBe(false);
    expect(JSON.stringify(spy.mock.calls)).not.toContain('123456');
  });
});
