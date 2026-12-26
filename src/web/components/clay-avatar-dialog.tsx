import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { useClayFinish } from '../lib/clay-avatar';
import { Button, Dialog, DialogContent, DialogTitle, Notice } from '../ui/ui';
import './clay-avatar-dialog.css';

type HatStyle = 'heartHalo' | 'travelHat' | 'beanie' | 'crown' | 'aviator' | 'none';
type Accessory = 'headphones' | 'glasses' | 'miniMic' | 'backpack' | 'scarf' | 'suitcase' | 'none';
type RenderStyle = 'plush' | 'flat';

export interface NotBotMascotConfig {
  color: 'skyBlue' | 'blushPink' | 'mint' | 'lavender' | 'peach' | 'gold' | 'charcoal';
  hat: HatStyle;
  accessory: Accessory;
  renderStyle: RenderStyle;
  name: string;
}

const defaultConfig: NotBotMascotConfig = {
  color: 'skyBlue',
  hat: 'heartHalo',
  accessory: 'none',
  renderStyle: 'plush',
  name: 'NotBot',
};

const hatLabels: Record<HatStyle, string> = {
  heartHalo: 'Heart Halo',
  travelHat: 'Travel Hat',
  beanie: 'Beanie',
  crown: 'Crown',
  aviator: 'Aviator Goggles',
  none: 'No Hat',
};

const accessoryLabels: Record<Accessory, string> = {
  headphones: 'Studio Headphones',
  glasses: 'Smart Glasses',
  miniMic: 'Mini Mic',
  backpack: 'Travel Backpack',
  scarf: 'Scarf',
  suitcase: 'Tiny Suitcase',
  none: 'No Accessory',
};

const renderStyleLabels: Record<RenderStyle, string> = {
  plush: 'Plush / Soft 3D',
  flat: 'Clean Flat',
};

const colorLabels: Record<string, string> = {
  skyBlue: 'Pastel Sky Blue',
  blushPink: 'Blush Pink',
  mint: 'Mint',
  lavender: 'Lavender',
  peach: 'Peach',
  gold: 'Gold',
  charcoal: 'Charcoal',
};

const hatOptions: HatStyle[] = ['heartHalo', 'travelHat', 'beanie', 'crown', 'aviator'];
const accessoryOptions: Accessory[] = ['headphones', 'glasses', 'miniMic', 'backpack', 'scarf', 'suitcase'];
const renderStyleOptions: RenderStyle[] = ['plush', 'flat'];

function pickRandomNotBotName(usedNames: string[]): string {
  const allNames = ['NotBot', 'Lumi', 'Mochi', 'Pip', 'Nova', 'Boba', 'Aero', 'Kiko', 'Yuki', 'Zippy'];
  const usedLower = new Set(usedNames.map((n) => n.trim().toLowerCase()));
  const free = allNames.filter((name) => !usedLower.has(name.toLowerCase()));
  return free.length > 0 ? free[0] : allNames[0];
}

export const ClayAvatarDialog = clayAvatarDialog;

export function clayAvatarDialog({
  open,
  mode,
  title,
  initialName,
  canEditName = true,
  avatar,
  busy = false,
  error = '',
  submitLabel,
  onClearError,
  onSubmit,
  onOpenChange,
  finalFocus,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  title?: string;
  initialName: string;
  canEditName?: boolean;
  avatar: string;
  busy?: boolean;
  error?: string;
  submitLabel?: string;
  onClearError?(): void;
  onSubmit(next: { name: string; avatar: string }): Promise<void> | void;
  onOpenChange(open: boolean): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
}) {
  const [config, setConfig] = useState<NotBotMascotConfig>(() => {
    const parsed = avatar ? JSON.parse(avatar) : { ...defaultConfig };
    return {
      color: parsed.color ?? defaultConfig.color,
      hat: parsed.hat ?? defaultConfig.hat,
      accessory: parsed.accessory ?? defaultConfig.accessory,
      renderStyle: parsed.renderStyle ?? defaultConfig.renderStyle,
      name: parsed.name ?? defaultConfig.name,
    };
  });
  const [name, setName] = useState(initialName);
  const nameInput = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) {
      const parsed = JSON.parse(avatar ?? JSON.stringify(defaultConfig));
      setConfig({
        color: parsed.color ?? defaultConfig.color,
        hat: parsed.hat ?? defaultConfig.hat,
        accessory: parsed.accessory ?? defaultConfig.accessory,
        renderStyle: parsed.renderStyle ?? defaultConfig.renderStyle,
        name: parsed.name ?? defaultConfig.name,
      });
      setName(parsed.name ?? defaultConfig.name);
    }
    wasOpen.current = open;
  }, [open, avatar]);

  useEffect(() => {
    if (!open || mode !== 'create') return;
    const frame = requestAnimationFrame(() => nameInput.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [open, mode, initialName]);

  const shuffle = () => {
    const randomColor = config.color;
    const randomHat = hatOptions[Math.floor(Math.random() * hatOptions.length)];
    const randomAccessory = accessoryOptions[Math.floor(Math.random() * accessoryOptions.length)];
    const randomStyle = renderStyleOptions[Math.floor(Math.random() * renderStyleOptions.length)];
    const randomName = pickRandomNotBotName([name]);

    setConfig({
      color: randomColor,
      hat: randomHat,
      accessory: randomAccessory,
      renderStyle: randomStyle,
      name: randomName,
    });
    setName(randomName);
  };

  const trimmedName = name.trim();
  const canSubmit = !busy && (!canEditName || trimmedName.length > 0);
  const heading = title ?? (mode === 'create' ? 'Style your NotBot' : `Edit ${initialName}`);
  const primaryLabel =
    submitLabel ??
    (busy ? (mode === 'create' ? 'Creating…' : 'Saving…') : mode === 'create' ? 'Create' : 'Save');

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="clay-dialog"
        aria-describedby={undefined}
        finalFocus={finalFocus}
        initialFocus={
          mode === 'create'
            ? undefined
            : () => document.querySelector<HTMLElement>('.dialog-content.clay-dialog')
        }
      >
        <form
          className="clay-dialog-form"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit) return;
            void onSubmit({
              name: canEditName ? trimmedName : initialName,
              avatar: JSON.stringify({
                color: config.color,
                hat: config.hat,
                accessory: config.accessory,
                renderStyle: config.renderStyle,
                name: trimmedName,
              }),
            });
          }}
        >
          <div className="clay-dialog-head">
            <DialogTitle>{heading}</DialogTitle>
          </div>

          <div className="clay-dialog-body">
            <div className="clay-dialog-preview">
              <div className="notbot-mascot-preview"
                   style={{background: `var(--clay-${colorLabels[config.color]})`}}>
                <span className="notbot-silhouette" title="NotBot mascot preview" />
              </div>
              {canEditName ? (
                <div className="clay-dialog-name-field">
                  <label className="clay-dialog-name-box">
                    <input
                      ref={nameInput}
                      className="clay-dialog-name-input"
                      type="text"
                      value={name}
                      placeholder="Give it a name"
                      spellCheck={false}
                      maxLength={24}
                      disabled={busy}
                      autoFocus={mode === 'create'}
                      aria-label="Name"
                      onChange={(event) => {
                        setName(event.target.value);
                        onClearError?.();
                      }}
                    />
                    <svg className="clay-dialog-name-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                      <path fill="currentColor" d="M19 21l-2-2.8 2-2.8h-3.3l2.5 3.3-2 2.8h-2.2l-1.5-2.8 4.5 1.3 1.5-2.8h-1.3l-2.5 3.3h-3.3l2-2.8h-2.2l1.5 2.8h2.2l-4.5-1.3-1.5 2.8h1.3l-2.5 3.3h3.3l-2 2.8h2.2l4.5 1.3 1.5 2.8h1.3l-2.5 3.3h3.3z" />
                    </svg>
                  </label>
                </div>
              ) : (
                <span className="clay-dialog-name">{initialName}</span>
              )}
              {error && <Notice kind="error">{error}</Notice>}
            </div>
          </div>

          <div className="clay-dialog-options">
            <fieldset className="clay-group">
              <legend className="sr-only">Color</legend>
              <div className="clay-swatches">
                {Object.entries(colorLabels).map(([key, label]) => (
                  <label key={key} className="clay-swatch" title={label}>
                    <input
                      type="radio"
                      name="clay-color"
                      value={key}
                      checked={config.color === key}
                      onChange={() => setConfig((current) => ({ ...current, color: key as NotBotMascotConfig['color'] }))}
                    />
                    <div className="clay-swatch-preview" style={{ background: colorLabels[key] }} />
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="clay-group">
              <legend className="sr-only">Hat & Accessories</legend>
              <div className="clay-hat-accessory-grid">
                <div className="clay-hat-group">
                  <legend className="clay-group-label">Hat</legend>
                  {hatOptions.map((hat) => (
                    <label key={hat} className="clay-hat-option">
                      <input
                        type="radio"
                        name="clay-hat"
                        value={hat}
                        checked={config.hat === hat}
                        onChange={() => setConfig((current) => ({ ...current, hat: hat }))}
                      />
                      <div className="clay-hat-preview" style={{ background: `var(--clay-${colorLabels[config.color]})` }}>
                        <svg className="clay-hat-svg" viewBox="0 0 24 24" focusable="false" aria-hidden="true" />
                      </div>
                    </label>
                  ))}
                </div>

                <div className="clay-accessory-group">
                  <legend className="clay-group-label">Accessory</legend>
                  {accessoryOptions.map((acc) => (
                    <label key={acc} className="clay-accessory-option">
                      <input
                        type="radio"
                        name="clay-accessory"
                        value={acc}
                        checked={config.accessory === acc}
                        onChange={() => setConfig((current) => ({ ...current, accessory: acc }))}
                      />
                      <div className="clay-accessory-preview" style={{ background: `var(--clay-${colorLabels[config.color]})` }}>
                        <svg className="clay-accessory-svg" viewBox="0 0 24 24" focusable="false" aria-hidden="true" />
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>

            <fieldset className="clay-group">
              <legend className="clay-group-label">Style</legend>
              <div className="clay-render-style">
                {renderStyleOptions.map((style) => (
                  <label key={style} className="clay-render-option">
                    <input
                      type="radio"
                      name="clay-render"
                      value={style}
                      checked={config.renderStyle === style}
                      onChange={() => setConfig((current) => ({ ...current, renderStyle: style }))}
                    />
                    <span>{renderStyleLabels[style]}</span>
                  </label>
                ))}
              </div>
              <span className="clay-group-hint">
                Applies to every NotBot on this computer.
              </span>
            </fieldset>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}