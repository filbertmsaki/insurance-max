import { SETUP_PREPARE, SETUP_REVIEW, type SetupOverview } from './api';

export function setupAccess(overview: SetupOverview, permissions: string[]) {
  return {
    canPrepare:
      permissions.includes(SETUP_PREPARE) &&
      overview.viewerIdentity.hasSetupPreparerAppointment !== false,
    canReview:
      permissions.includes(SETUP_REVIEW) &&
      overview.viewerIdentity.hasSetupReviewerAppointment !== false,
  };
}

export const preparerAppointmentRequired =
  'You need a current Finance preparer appointment for this book. Ask your company administrator to check your assignment.';
