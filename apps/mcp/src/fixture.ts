// Test fixture: a database with one column of every v1 type.
import type { Property } from './tables.js';

export const PAGE_ID = '11111111-1111-4111-8111-111111111111';
export const LINK_ID = '22222222-2222-4222-8222-222222222222';

export const props = (): Property[] => [
  { id: 'title001', name: 'Name', type: 'text', isPrimary: true },
  { id: 'amount01', name: 'Amount', type: 'number', isPrimary: false, typeOptions: { format: 'plain' } },
  { id: 'done0001', name: 'Done', type: 'checkbox', isPrimary: false },
  { id: 'due00001', name: 'Due', type: 'date', isPrimary: false, typeOptions: { includeTime: false } },
  {
    id: 'status01',
    name: 'Status',
    type: 'select',
    isPrimary: false,
    typeOptions: {
      options: [
        { id: 'optopen1', name: 'Open', color: 'blue' },
        { id: 'optdone1', name: 'Done', color: 'green' },
        { id: 'optstuck', name: 'Stuck, waiting', color: 'red' },
      ],
    },
  },
  {
    id: 'tags0001',
    name: 'Tags',
    type: 'multiSelect',
    isPrimary: false,
    typeOptions: {
      options: [
        { id: 'tagalpha', name: 'alpha', color: 'gray' },
        { id: 'tagbeta1', name: 'beta', color: 'pink' },
      ],
    },
  },
  { id: 'site0001', name: 'Site', type: 'url', isPrimary: false },
  { id: 'mail0001', name: 'Email', type: 'email', isPrimary: false },
  { id: 'tel00001', name: 'Phone', type: 'phone', isPrimary: false },
  { id: 'link0001', name: 'Related', type: 'page', isPrimary: false },
];
