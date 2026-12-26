import type { FeedbackDelivery } from '../ports/feedback.ts';
import { createNotBotFeedback } from '../providers/notbot/feedback.ts';

export function createFeedbackDelivery(
  env: Record<string, string | undefined> = process.env,
): FeedbackDelivery {
  const defaultFeedbackUrl = 'https://localhost/webhook/notbot/feedback';
  const feedbackUrl = env.NOTBOT_FEEDBACK_URL ?? defaultFeedbackUrl;
  const feedbackEnabled = env.NOTBOT_FEEDBACK_ENABLED !== 'false';
  if (
    feedbackEnabled &&
    feedbackUrl &&
    feedbackUrl !== defaultFeedbackUrl &&
    !env.NOTBOT_FEEDBACK_RECEIPT_URL_PREFIX
  )
    throw Object.assign(
      new Error('Set NOTBOT_FEEDBACK_RECEIPT_URL_PREFIX when using a custom feedback intake.'),
      { code: 'FEEDBACK_RECEIPT_PREFIX_REQUIRED' },
    );
  return createNotBotFeedback({
    enabled: feedbackEnabled,
    url: feedbackUrl,
    token: env.NOTBOT_FEEDBACK_TOKEN,
    receiptUrlPrefix:
      feedbackUrl === defaultFeedbackUrl ? undefined : env.NOTBOT_FEEDBACK_RECEIPT_URL_PREFIX,
    recipient: feedbackUrl === defaultFeedbackUrl ? 'notbot' : undefined,
  });
}
