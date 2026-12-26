import { z } from 'zod';

export const autoReplyChannels = [
  'gmail',
  'whatsapp',
  'facebook',
  'instagram',
  'telegram',
] as const;
export type AutoReplyChannel = (typeof autoReplyChannels)[number];

export const autoReplyChannelNames: Record<AutoReplyChannel, string> = {
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
  facebook: 'Facebook Messenger',
  instagram: 'Instagram',
  telegram: 'Telegram',
};

export const autoReplyModes = ['off', 'draft', 'auto_send'] as const;
export type AutoReplyMode = (typeof autoReplyModes)[number];

export const autoReplyModeLabels: Record<AutoReplyMode, string> = {
  off: 'Off',
  draft: 'Draft Only',
  auto_send: 'Auto-Send',
};

export const autoReplyTones = ['friendly', 'professional', 'concise', 'custom'] as const;
export type AutoReplyTone = (typeof autoReplyTones)[number];

export const autoReplyToneLabels: Record<AutoReplyTone, string> = {
  friendly: 'Friendly',
  professional: 'Professional',
  concise: 'Concise',
  custom: 'Custom',
};

export const autoReplyToneGuidance: Record<AutoReplyTone, string> = {
  friendly: 'Write in a warm, friendly and helpful voice.',
  professional: 'Write in a clear, professional and polite voice.',
  concise: 'Write a short, direct reply in one or two sentences.',
  custom: 'Follow the owner instructions for tone and wording.',
};

export const autoReplyActivityStatuses = [
  'processing',
  'drafted',
  'sent',
  'ignored',
  'blocked',
  'error',
  'discarded',
] as const;
export type AutoReplyActivityStatus = (typeof autoReplyActivityStatuses)[number];

export const autoReplyActivityStatusLabels: Record<AutoReplyActivityStatus, string> = {
  processing: 'Processing',
  drafted: 'Draft',
  sent: 'Sent',
  ignored: 'Ignored',
  blocked: 'Blocked',
  error: 'Error',
  discarded: 'Discarded',
};

export type AutoReplyChannelState = 'connected' | 'needs_auth' | 'error' | 'paused';

export const autoReplyChannelStateLabels: Record<AutoReplyChannelState, string> = {
  connected: 'Connected',
  needs_auth: 'Needs auth',
  error: 'Error',
  paused: 'Paused',
};

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const timezonePattern = /^[A-Za-z0-9_+\-/]{1,80}$/;

export function autoReplyTimeZone(value: string) {
  if (!timezonePattern.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const timeWindowSchema = z
  .object({
    enabled: z.boolean(),
    start: z.string().regex(timePattern, 'Use HH:MM, for example 09:00.'),
    end: z.string().regex(timePattern, 'Use HH:MM, for example 17:00.'),
  })
  .strict();

const workingHoursSchema = timeWindowSchema
  .extend({
    days: z.array(z.number().int().min(0).max(6)).max(7),
  })
  .strict();

const lineList = z.array(z.string().trim().min(1).max(200)).max(100);

export const autoReplyChannelConfigSchema = z
  .object({
    mode: z.enum(autoReplyModes),
    tone: z.enum(autoReplyTones),
    instructions: z.string().max(4000),
    timezone: z
      .string()
      .max(80)
      .refine(autoReplyTimeZone, 'Use a time zone such as UTC or Europe/Berlin.'),
    workingHours: workingHoursSchema,
    quietHours: timeWindowSchema,
    cooldownSeconds: z.number().int().min(0).max(86_400),
    maxRepliesPerHour: z.number().int().min(1).max(120),
    duplicateWindowMinutes: z.number().int().min(1).max(1440),
    allowedSenders: lineList,
    blockedSenders: lineList,
    blockedKeywords: z.array(z.string().trim().min(1).max(200)).max(100),
    knowledgeEnabled: z.boolean(),
    includePromotions: z.boolean(),
    allowGroups: z.boolean(),
    pageId: z.string().trim().max(40).optional(),
  })
  .strict();

export const autoReplyChannelPatchSchema = autoReplyChannelConfigSchema.partial().strict();

export type AutoReplyChannelConfig = z.infer<typeof autoReplyChannelConfigSchema>;
export type AutoReplyChannelPatch = z.infer<typeof autoReplyChannelPatchSchema>;

export interface AutoReplyConfig {
  paused: boolean;
  channels: Record<AutoReplyChannel, AutoReplyChannelConfig>;
  updatedAt?: string;
}

export function defaultAutoReplyChannelConfig(channel: AutoReplyChannel): AutoReplyChannelConfig {
  return {
    mode: 'draft',
    tone: 'friendly',
    instructions: '',
    timezone: 'UTC',
    workingHours: { enabled: false, start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] },
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
    cooldownSeconds: 60,
    maxRepliesPerHour: 20,
    duplicateWindowMinutes: 10,
    allowedSenders: [],
    blockedSenders: [],
    blockedKeywords: [],
    knowledgeEnabled: true,
    includePromotions: false,
    allowGroups: false,
    ...(channel === 'facebook' ? { pageId: '' } : {}),
  };
}

export function defaultAutoReplyConfig(): AutoReplyConfig {
  return {
    paused: false,
    channels: Object.fromEntries(
      autoReplyChannels.map((channel) => [channel, defaultAutoReplyChannelConfig(channel)]),
    ) as Record<AutoReplyChannel, AutoReplyChannelConfig>,
  };
}

const weekdayIndex: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function autoReplyZonedTime(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  return {
    day: weekdayIndex[pick('weekday')] ?? 0,
    minutes: (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0),
  };
}

function clockMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function autoReplyWindowContains(window: { start: string; end: string }, minutes: number) {
  const start = clockMinutes(window.start);
  const end = clockMinutes(window.end);
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export function autoReplyScheduleState(
  config: AutoReplyChannelConfig,
  date: Date,
): { allowed: boolean; reason?: 'working_hours' | 'quiet_hours' } {
  const { day, minutes } = autoReplyZonedTime(date, config.timezone);
  if (
    config.workingHours.enabled &&
    (!config.workingHours.days.includes(day) ||
      !autoReplyWindowContains(config.workingHours, minutes))
  )
    return { allowed: false, reason: 'working_hours' };
  if (config.quietHours.enabled && autoReplyWindowContains(config.quietHours, minutes))
    return { allowed: false, reason: 'quiet_hours' };
  return { allowed: true };
}

export interface AutoReplyKnowledge {
  title: string;
  snippet: string;
}

export interface AutoReplyCheck {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface AutoReplyActivityEntry {
  id: string;
  channel: AutoReplyChannel;
  status: AutoReplyActivityStatus;
  mode: AutoReplyMode | null;
  sender: string;
  threadId: string | null;
  subject: string | null;
  incoming: string;
  reply: string;
  reason: string | null;
  error: string | null;
  knowledge: AutoReplyKnowledge[];
  providerId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AutoReplyChannelStatusView {
  channel: AutoReplyChannel;
  state: AutoReplyChannelState;
  mode: AutoReplyMode;
  detail: string;
  account?: string;
}

export interface AutoReplyOverview {
  config: AutoReplyConfig;
  statuses: AutoReplyChannelStatusView[];
  activity: AutoReplyActivityEntry[];
  cloud: 'upcoming';
  localOnly: true;
  counts: { total: number; drafts: number };
  webhooks: Array<{ channel: AutoReplyChannel; path: string; available: boolean }>;
}

export const autoReplyDryRunSchema = z
  .object({
    channel: z.enum(autoReplyChannels),
    message: z.string().trim().min(1).max(10_000),
    sender: z.string().trim().max(200).optional(),
    subject: z.string().trim().max(500).optional(),
    config: autoReplyChannelPatchSchema.optional(),
  })
  .strict();

export type AutoReplyDryRunRequest = z.infer<typeof autoReplyDryRunSchema>;

export interface AutoReplyDryRunResponse {
  channel: AutoReplyChannel;
  mode: AutoReplyMode;
  outcome: 'send' | 'draft' | 'none';
  blocked: boolean;
  reason: string | null;
  reply: string;
  knowledge: AutoReplyKnowledge[];
  checks: AutoReplyCheck[];
}

export function autoReplyWebhookPath(channel: AutoReplyChannel) {
  return `/api/auto-reply/webhooks/${channel}`;
}
