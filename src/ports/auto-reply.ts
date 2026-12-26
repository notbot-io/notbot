import type {
  AutoReplyChannel,
  AutoReplyChannelConfig,
  AutoReplyKnowledge,
} from '../shared/auto-reply.ts';

export interface AutoReplyInbound {
  channel: AutoReplyChannel;
  provider: string;
  messageId: string;
  threadId: string;
  senderId: string;
  senderName?: string;
  subject?: string;
  text: string;
  receivedAt: string;
  isEcho?: boolean;
  isAutomated?: boolean;
  isGroup?: boolean;
  replyToId?: string;
  accountId?: string;
  pageId?: string;
}

export interface AutoReplyOutbound {
  text: string;
}

export interface AutoReplyAdapterStatus {
  state: 'connected' | 'needs_auth' | 'error';
  detail?: string;
  account?: string;
  selfIds: string[];
}

export interface AutoReplyWebhookRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  query: unknown;
  body: Uint8Array;
}

export interface AutoReplyWebhookResult {
  status: number;
  body: string | Record<string, unknown>;
  contentType?: string;
  messages?: AutoReplyInbound[];
}

export interface AutoReplyAdapter {
  channel: AutoReplyChannel;
  status(): Promise<AutoReplyAdapterStatus>;
  poll?(signal: AbortSignal, config: AutoReplyChannelConfig): Promise<AutoReplyInbound[]>;
  send(
    message: AutoReplyInbound,
    reply: AutoReplyOutbound,
    signal?: AbortSignal,
  ): Promise<{ id?: string }>;
  webhook?(request: AutoReplyWebhookRequest): Promise<AutoReplyWebhookResult>;
}

export interface AutoReplyGeneratorInput {
  channel: AutoReplyChannel;
  config: AutoReplyChannelConfig;
  message: AutoReplyInbound;
  knowledge: AutoReplyKnowledge[];
}

export interface AutoReplyGenerator {
  generate(input: AutoReplyGeneratorInput, signal?: AbortSignal): Promise<string>;
}
