import { lazy, Suspense, useState, useEffect, useRef, type ReactNode, type ReactComponentElement } from 'react';
import type { Task } from '../../shared/contracts';
import { botInstructionsLimit, botNameLimit, type BotOpenSource } from '../../shared/bot-profile';
import { defaultNotBotClayAvatar, isClayAvatar, parseClayAvatar } from '../../shared/clay-avatar';
import { ModelSelection } from '../../shared/models';
import { api, errorMessage } from '../lib/api';
import { botsChanged, toast, type Bot } from '../lib/bots';
import { useClayAvailable } from '../lib/clay-avatar';
import { useModels } from '../hooks/use-models';
import { modelOf } from './model-targets';
import { Pencil, ChevronRight } from '../ui/icons';
import { NotBotAvatar, BotAvatar } from './bot-avatar';
import { ClayAvatarDialog } from './clay-avatar-dialog';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Loading,
  Notice,
} from '../ui/ui';

type SaveBot = (name: string, avatar: string) => Promise<void>;

export function BotSettings({
  bots,
  setBots,
  available,
  setAvailable,
  clayOpen,
  setClayOpen,
  name,
  clayAvatar,
}: {
  bots: Bot[];
  setBots: (bots: Bot[]) => void;
  available: boolean;
  setAvailable: (available: boolean) => void;
  clayOpen: boolean;
  setClayOpen: (clayOpen: boolean) => void;
  name: string;
  clayAvatar: string;
}) {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (nextName: string, nextAvatar: string) => {
    setBusy(true);
    setError('');
    try {
      void onCreated(nextName, nextAvatar);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const onCreated = async (nextName: string, nextAvatar: string) => {
    const trimmedName = nextName.trim();
    if (!trimmedName) return;
    const newBot: Bot = {
      id: `bot-${Date.now()}`,
      name: trimmedName,
      job: '',
      instructions: '',
      avatar: nextAvatar,
      model: 'basic' as unknown as ModelSelection,
      createdAt: new Date().toISOString(),
      status: 'idle',
      question: null,
      lastMessage: null,
      latestReply: null,
      conversationId: `conv-${Date.now()}`,
    };
    const newBots = [...(bots || []), newBot];
    setBots(newBots);
    toast(`Created ${trimmedName}`);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="clay-settings-dialog">
        <DialogTitle>Settings</DialogTitle>

        <div className="clay-settings-tabs">
          <Button variant="secondary" onClick={() => setMenuOpen(true)}>
            Change Avatar
          </Button>

          <Button variant="secondary" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>

        {clayOpen && available && (
          <ClayAvatarDialog
            open={clayOpen}
            mode="edit"
            initialName={name}
            avatar={clayAvatar}
            busy={busy}
            error={error}
            onClearError={() => setError('')}
            onOpenChange={setClayOpen}
            onSubmit={async (next: { name: string; avatar: string }) => {
              await handleSubmit(next.name, next.avatar);
            }}
          />
        )}

        {clayOpen && !available && (
          <Notice kind="error">
            Clay service unavailable. Using default avatar.
          </Notice>
        )}
      </DialogContent>
    </Dialog>
  );
}