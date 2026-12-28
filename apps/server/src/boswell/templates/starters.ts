// BoswellOS page templates (AGPL-3.0).
// The four built-in starters. They live in code, can't be changed, and their
// ids are "starter:<name>".

type Node = Record<string, any>;

const text = (value: string): Node => ({ type: 'text', text: value });
const heading = (level: number, value: string): Node => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const para = (value?: string): Node =>
  value ? { type: 'paragraph', content: [text(value)] } : { type: 'paragraph' };
const bullets = (items: string[]): Node => ({
  type: 'bulletList',
  content: items.map((item) => ({ type: 'listItem', content: [para(item)] })),
});
const tasks = (items: string[]): Node => ({
  type: 'taskList',
  content: items.map((item) => ({
    type: 'taskItem',
    attrs: { checked: false },
    content: [para(item)],
  })),
});
const doc = (...content: Node[]): Node => ({ type: 'doc', content });

export interface Starter {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  content: Node;
}

export const STARTER_PREFIX = 'starter:';

const STARTERS: Starter[] = [
  {
    id: 'starter:meeting-notes',
    title: 'Meeting notes',
    description: 'Who was there, what was said, and who does what next.',
    icon: null,
    content: doc(
      heading(2, 'Details'),
      bullets(['Date:', 'People there:']),
      heading(2, 'What we talked about'),
      para('Write the main points here.'),
      heading(2, 'What we decided'),
      bullets(['']),
      heading(2, 'Next steps'),
      tasks(['Who will do what, and by when?']),
    ),
  },
  {
    id: 'starter:project-plan',
    title: 'Project plan',
    description: 'The goal, who is involved, the steps, and what could go wrong.',
    icon: null,
    content: doc(
      heading(2, 'Goal'),
      para('What are we trying to get done, and why does it matter?'),
      heading(2, 'Who is involved'),
      bullets(['Owner:', 'Helpers:']),
      heading(2, 'Steps'),
      tasks(['First step', 'Second step', 'Third step']),
      heading(2, 'Deadline'),
      para('When does this need to be finished?'),
      heading(2, 'What could go wrong'),
      bullets(['']),
    ),
  },
  {
    id: 'starter:weekly-plan',
    title: 'Weekly plan',
    description: 'The few things that matter this week, and a place to look back.',
    icon: null,
    content: doc(
      heading(2, 'Top three things this week'),
      tasks(['', '', '']),
      heading(2, 'Day by day'),
      bullets(['Monday:', 'Tuesday:', 'Wednesday:', 'Thursday:', 'Friday:']),
      heading(2, 'Looking back'),
      para('What went well? What would you change next week?'),
    ),
  },
  {
    id: 'starter:decision',
    title: 'Decision',
    description: 'Write down what was decided and why, so nobody has to ask again.',
    icon: null,
    content: doc(
      heading(2, 'The question'),
      para('What needs to be decided?'),
      heading(2, 'Options'),
      bullets(['Option one', 'Option two']),
      heading(2, 'What we chose'),
      para('Write the choice here.'),
      heading(2, 'Why'),
      para('The reasons behind it.'),
      heading(2, 'Who needs to know'),
      tasks(['Tell the people this affects']),
    ),
  },
];

export function listStarters(): Starter[] {
  return STARTERS;
}

export function findStarter(templateId: string): Starter | undefined {
  if (!templateId?.startsWith(STARTER_PREFIX)) return undefined;
  return STARTERS.find((s) => s.id === templateId);
}

export function isStarterId(templateId: string): boolean {
  return Boolean(templateId?.startsWith(STARTER_PREFIX));
}
