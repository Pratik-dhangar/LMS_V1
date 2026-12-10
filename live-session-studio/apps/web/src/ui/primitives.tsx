import { forwardRef, useRef, useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import * as RadixPopover from '@radix-ui/react-popover';
import * as RadixSwitch from '@radix-ui/react-switch';
import * as RadixTabs from '@radix-ui/react-tabs';
import * as RadixTooltip from '@radix-ui/react-tooltip';

type ButtonProps = ComponentPropsWithoutRef<'button'> & { variant?: 'default' | 'primary' | 'ghost' };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { type = 'button', variant = 'default', className = '', ...props }, ref,
) {
  return <button ref={ref} type={type} className={`ui-button ${className}`} data-variant={variant} {...props} />;
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonProps & { label: string; tooltip?: string; tooltipSide?: 'top' | 'right' | 'bottom' | 'left' }
>(function IconButton(
  { label, tooltip, tooltipSide, title, className = '', ...props },
  ref,
) {
  const tip = tooltip ?? title ?? label;
  const expanded = Boolean(props['aria-expanded'] && props['aria-expanded'] !== 'false');
  return (
    <Tooltip label={tip} side={tooltipSide} disabled={expanded}>
      <Button ref={ref} className={`ui-icon-button ${className}`} aria-label={label} {...props} />
    </Tooltip>
  );
});

export function Toggle({ label, className = '', ...props }: ComponentPropsWithoutRef<typeof RadixSwitch.Root> & { label: string }) {
  return (
    <RadixSwitch.Root className={`ui-switch ${className}`} aria-label={label} {...props}>
      <RadixSwitch.Thumb className="ui-switch-thumb" />
    </RadixSwitch.Root>
  );
}

export function Popover({ trigger, children, label, contentClassName = '', side = 'bottom', ...props }: {
  trigger: ReactElement;
  children: ReactNode;
  label: string;
  contentClassName?: string;
  side?: ComponentPropsWithoutRef<typeof RadixPopover.Content>['side'];
} & ComponentPropsWithoutRef<typeof RadixPopover.Root>) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedWithEscape = useRef(false);
  return (
    <RadixPopover.Root {...props}>
      <RadixPopover.Trigger ref={triggerRef} asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content aria-label={label} className={`ui-popover ${contentClassName}`} side={side} sideOffset={10} collisionPadding={10}
          onEscapeKeyDown={() => { closedWithEscape.current = true; }}
          onCloseAutoFocus={(event) => {
            if (!closedWithEscape.current) return;
            closedWithEscape.current = false;
            event.preventDefault();
            const trigger = triggerRef.current;
            const doc = trigger?.ownerDocument;
            if (doc && (doc.activeElement === doc.body || !doc.activeElement?.isConnected)) trigger.focus();
          }}>
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

export const Tooltip = forwardRef<
  HTMLButtonElement,
  {
    children: ReactElement;
    label: string;
    side?: 'top' | 'right' | 'bottom' | 'left';
    disabled?: boolean;
  } & ComponentPropsWithoutRef<'button'>
>(function Tooltip({ children, label, side = 'top', disabled = false, ...props }, ref) {
  const [open, setOpen] = useState(false);
  const pointerInsideRef = useRef(false);
  const insideDialogRef = useRef(false);
  const expanded = disabled || props['aria-expanded'] === true || props['aria-expanded'] === 'true';
  return (
    <RadixTooltip.Provider delayDuration={500} skipDelayDuration={250}>
      <RadixTooltip.Root
        open={!expanded && open}
        onOpenChange={(next) => {
          if (!next) {
            setOpen(false);
            return;
          }
          if (!expanded && (!insideDialogRef.current || pointerInsideRef.current)) {
            setOpen(true);
          }
        }}
      >
        <RadixTooltip.Trigger
          ref={ref}
          asChild
          {...props}
          onPointerEnter={(e) => {
            pointerInsideRef.current = true;
            props.onPointerEnter?.(e);
          }}
          onPointerLeave={(e) => {
            pointerInsideRef.current = false;
            props.onPointerLeave?.(e);
          }}
          onFocus={(e) => {
            insideDialogRef.current = Boolean(e.currentTarget.closest('[role="dialog"]'));
            props.onFocus?.(e);
          }}
        >
          {children}
        </RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content className="ui-tooltip" side={side} sideOffset={6}>
            {label}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
});

export function Dialog({ title, description, children, trigger, contentClassName = '', ...props }: {
  title: string;
  description: string;
  children: ReactNode;
  trigger?: ReactElement;
  contentClassName?: string;
} & ComponentPropsWithoutRef<typeof RadixDialog.Root>) {
  return (
    <RadixDialog.Root {...props}>
      {trigger && <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger>}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="ui-dialog-overlay" />
        <RadixDialog.Content className={`ui-dialog ${contentClassName}`}>
          <RadixDialog.Title>{title}</RadixDialog.Title>
          <RadixDialog.Description>{description}</RadixDialog.Description>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Pill({ children, className = '', ...props }: ComponentPropsWithoutRef<'span'>) {
  return <span className={`ui-pill ${className}`} {...props}>{children}</span>;
}

type Option = { value: string; label: string; content?: ReactNode };

export function Tabs({ label, options, ...props }: { label: string; options: readonly Option[] } & ComponentPropsWithoutRef<typeof RadixTabs.Root>) {
  return (
    <RadixTabs.Root {...props}>
      <RadixTabs.List aria-label={label} className="ui-segmented">
        {options.map((option) => <RadixTabs.Trigger key={option.value} value={option.value}>{option.label}</RadixTabs.Trigger>)}
      </RadixTabs.List>
      {options.map((option) => <RadixTabs.Content key={option.value} value={option.value}>{option.content}</RadixTabs.Content>)}
    </RadixTabs.Root>
  );
}

export function Segmented({ label, options, value, onChange }: {
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ui-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <Button key={option.value} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}
        </Button>
      ))}
    </div>
  );
}
