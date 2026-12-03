import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { MessageSquare, Pin, X } from 'lucide-react';
import { Button, IconButton } from '../../../ui/primitives';
import type { SessionRuntime } from '../RoomPages';
import { publish } from '../TrainerBoardControls';
import { widgetCopy as copy } from './widgetsStrings';

export function MessageIsland({ rt }: { rt: SessionRuntime }) {
  const plain = useStore(rt.boardStore, (s) => s.ephemeralState.prompt);
  const qa = useStore(rt.boardStore, (s) => s.ephemeralState.qa_open);
  const [visible, setVisible] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [answer, setAnswer] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const askId = typeof qa?.id === 'string' ? qa.id : null;
  const text = plain?.text ?? qa?.question;
  const showingQuestion = Boolean(typeof plain?.text !== 'string' && askId);

  useEffect(() => {
    setAnswer('');
    setSubmitted(false);
    return () => window.clearTimeout(timer.current);
  }, [askId]);

  useEffect(() => {
    setVisible(Boolean(plain || qa));
    setPinned(false);
  }, [plain, askId, qa]);

  useEffect(() => {
    if (!visible || pinned || showingQuestion) return;
    const hide = window.setTimeout(() => setVisible(false), 10000);
    return () => window.clearTimeout(hide);
  }, [visible, pinned, showingQuestion, plain]);

  if (!visible || typeof text !== 'string') {
    if (!askId) return null;
    return <Button className="message-reopen" onClick={() => {
      if (plain) rt.boardStore.getState().setEphemeral('prompt', {});
      setVisible(true);
    }}><MessageSquare aria-hidden />{copy.reopen}</Button>;
  }

  const sendAnswer = (value: string) => { if (askId) publish(rt, 'qa_answer', { id: askId, text: value }); };
  return <section className="message-island" data-testid="message-island" aria-label={showingQuestion ? copy.answer : undefined}>
    <MessageSquare size={20} aria-hidden />
    <div className="message-island-main"><strong>{text}</strong>
      {showingQuestion && <form onSubmit={(event) => {
        event.preventDefault();
        if (!askId || submitted) return;
        window.clearTimeout(timer.current);
        sendAnswer(answer);
        publish(rt, 'qa_submit', { id: askId });
        setSubmitted(true);
      }}>
        <input value={answer} maxLength={1200} aria-label={copy.answer} placeholder={copy.answer} disabled={submitted}
          onChange={(event) => {
            const value = event.target.value;
            setAnswer(value);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => sendAnswer(value), 150);
          }} />
        <Button type="submit" disabled={submitted}>{submitted ? copy.submitted : copy.submit}</Button>
      </form>}
    </div>
    {!showingQuestion && <IconButton label={copy.keep} aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Pin aria-hidden /></IconButton>}
    <IconButton label={copy.close} onClick={() => setVisible(false)}><X aria-hidden /></IconButton>
  </section>;
}
