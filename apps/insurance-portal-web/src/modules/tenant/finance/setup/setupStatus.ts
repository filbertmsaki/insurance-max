import type { SetupOverview } from './api';

type SetupStep = SetupOverview['steps'][number];
export type StepTone = 'done' | 'waiting' | 'attention' | 'draft' | 'todo';

export function setupStatus(item: SetupStep) {
  if (item.complete) return 'Reviewed';
  switch (item.latest?.state) {
    case 'SUBMITTED':
      return 'Awaiting review';
    case 'REJECTED':
      return 'Changes requested';
    case 'DRAFT':
      return 'Draft saved';
    case 'REVIEWED_INACTIVE':
      return 'Needs attention';
    default:
      return 'Not started';
  }
}

export function stepTone(item: SetupStep): StepTone {
  if (item.complete) return 'done';
  switch (item.latest?.state) {
    case 'SUBMITTED':
      return 'waiting';
    case 'REJECTED':
    case 'REVIEWED_INACTIVE':
      return 'attention';
    case 'DRAFT':
      return 'draft';
    default:
      return 'todo';
  }
}
