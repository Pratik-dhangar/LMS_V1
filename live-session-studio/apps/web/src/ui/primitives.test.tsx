import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button, Popover, Toggle } from './primitives';
import { ToastProvider, useToast } from './Toast';

describe('Studio primitives', () => {
  it('names the switch and reports the new checked state', () => {
    const changed = vi.fn();
    render(<Toggle label="Allow drawing" onCheckedChange={changed} />);
    const toggle = screen.getByRole('switch', { name: 'Allow drawing' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(changed).toHaveBeenCalledWith(true);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('puts focus in the popover and returns it when Escape closes it', async () => {
    render(<Popover label="Tools" trigger={<Button>Show tools</Button>}><Button>Pen</Button></Popover>);
    const trigger = screen.getByRole('button', { name: 'Show tools' });
    trigger.focus();
    // Browsers dispatch a click from Enter on a focused native button.
    fireEvent.click(trigger, { detail: 0 });
    const pen = screen.getByRole('button', { name: 'Pen' });
    expect(pen).toHaveFocus();
    fireEvent.keyDown(pen, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Tools' })).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('announces errors and removes the toast after four seconds', () => {
    vi.useFakeTimers();
    try {
      function Action() {
        const showToast = useToast();
        return <Button onClick={() => showToast('Access denied', true)}>Save</Button>;
      }
      render(<ToastProvider><Action /></ToastProvider>);
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Access denied');
      act(() => vi.advanceTimersByTime(4000));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
