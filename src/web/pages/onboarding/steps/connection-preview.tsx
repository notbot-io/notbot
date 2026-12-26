import type { RevealStep } from '../motion';

export const connectionSequence: RevealStep[] = [{ typing: 500 }, { wait: 200 }, { wait: 200 }];

export const emailCopy = {
  introduction:
    'I’m here to take things off your plate. Connect your email and I’ll look through your recent messages to suggest a few tasks I can handle for you.',
  action: 'Connect',
  note: 'Google will ask you to sign in and approve Gmail access. Gmail connects directly from this computer with your own Google OAuth client.',
};
