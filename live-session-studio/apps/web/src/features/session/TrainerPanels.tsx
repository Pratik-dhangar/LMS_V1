import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { Apple, Banana, Car, PawPrint, X } from 'lucide-react';
import type { ImageObj } from '@live-session-studio/protocol';
import { Icon } from '../../ui/icons';
import { Button, IconButton, Toggle } from '../../ui/primitives';
import { sendObjectAdd } from '../board/boardActions';
import { toView } from '../board/camera';
import type { SessionRuntime } from './RoomPages';
import { AssetLibrary } from './assets/AssetLibrary';
import { publish } from './TrainerBoardControls';
import { trainerStrings as copy } from './trainerStrings';
import { widgetCopy } from './widgets/widgetsStrings';

const panels = { content: Icon.Content, prompt: Icon.Prompt };
export type TrainerPanelId = keyof typeof panels;

const demoArt = [
  { icon: Apple, color: '#dc2626', path: 'M12 7c-1-2-4-2-6 0-2.5 3-1 9 2 12 1.2 1 2.5 1 4 .3 1.5.7 2.8.7 4-.3 3-3 4.5-9 2-12-2-2-5-2-6 0ZM12 7c0-2 1-4 3-5' },
  { icon: Banana, color: '#eab308', path: 'M4 13c0 5 4 8 9 8 4 0 7-3 8-7-3 2-7 2-10 0S6 9 5 4C4 6 4 9 4 13Z' },
  { icon: PawPrint, color: '#92400e', path: 'M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.8 1.2c-.8-2.6-4-3.2-4-6A5 5 0 0 1 9 10ZM11 3v2m7 1v2m2 5v2' },
  { icon: Car, color: '#2563eb', path: 'M5 17H3v-5l2-5h12l3 5h1v5h-2m-12 0a2 2 0 1 0 0 .01m10-.01a2 2 0 1 0 0 .01M5 12h14' },
] as const;

export function TrainerPanels({
  rt,
  active: controlledActive,
  onActiveChange,
}: {
  rt: SessionRuntime;
  active?: TrainerPanelId | null;
  onActiveChange?: (panel: TrainerPanelId | null) => void;
}) {
  const [uncontrolledActive, setUncontrolledActive] = useState<TrainerPanelId | null>(null);
  const active = controlledActive !== undefined ? controlledActive : uncontrolledActive;
  const setActive = (next: TrainerPanelId | null) => {
    setUncontrolledActive(next);
    onActiveChange?.(next);
  };
  const [query, setQuery] = useState('');
  const [prompt, setPrompt] = useState('');
  const question = useStore(rt.boardStore, (s) => s.ephemeralState.qa_open);
  const answer = useStore(rt.boardStore, (s) => s.ephemeralState.qa_answer);
  const submitted = useStore(rt.boardStore, (s) => !!s.ephemeralState.qa_open && s.ephemeralState.qa_submit?.id === s.ephemeralState.qa_open.id);
  const promptMeter = useStore(rt.boardStore, (s) => s.ephemeralState.prompt_meter);
  const reinforcement = useStore(rt.boardStore, (s) => s.ephemeralState.reinforcement);
  const meters = reinforcement?.visible === true;
  const liveAnswer = answer?.id === question?.id ? answer?.text : undefined;
  const selectedBucketColor = useStore(rt.boardStore, (state) => {
    const selected = state.objects.find((item) => item.id === state.selectedIds[0]);
    return selected?.kind === 'bucket' ? selected.color : undefined;
  });

  useEffect(() => {
    if (meters && selectedBucketColor && reinforcement?.color !== selectedBucketColor) {
      publish(rt, 'reinforcement', { ...reinforcement, color: selectedBucketColor });
    }
  }, [meters, reinforcement, rt, selectedBucketColor]);

  useEffect(() => {
    if (!active) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') setActive(null); };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [active]);

  const addDemo = (index: number) => {
    const { color, path } = demoArt[index]!;
    const s = rt.boardStore.getState();
    const view = toView(s.camera, s.viewport.width, s.viewport.height);
    const src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" stroke="${color}" fill="${color}" fill-opacity=".24" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>`)}`;
    const item: ImageObj = {
      id: crypto.randomUUID(), kind: 'image', x: Math.round(view.cx + 20 + index * 90), y: Math.round(view.cy - 85),
      w: 96, h: 96, z: s.objects.reduce((max, object) => Math.max(max, object.z), 0) + 1, rev: 1,
      title: copy.demoItems[index], src,
    };
    sendObjectAdd(rt.boardStore, item, rt.send);
  };

  const sendPrompt = (question: boolean) => {
    const text = prompt.trim();
    if (!text) return;
    if (question) publish(rt, 'qa_open', { id: crypto.randomUUID(), question: text });
    else publish(rt, 'prompt', { text, id: crypto.randomUUID() });
    setPrompt('');
  };

  return <>
    <div className="session-launcher" role="group" aria-label={copy.launcher}>
      {(Object.keys(panels) as TrainerPanelId[]).map((id) => {
        const PanelIcon = panels[id];
        return (
          <IconButton
            key={id}
            variant="ghost"
            label={copy.panels[id]}
            tooltip={copy.panels[id]}
            aria-expanded={active === id}
            onClick={() => setActive(active === id ? null : id)}
          >
            <PanelIcon aria-hidden />
          </IconButton>
        );
      })}
    </div>
    {active && <section className="session-panel" aria-label={copy.panels[active]}>
      <div className="session-panel-header"><h2>{copy.panels[active]}</h2><IconButton label={copy.closePanel} variant="ghost" onClick={() => setActive(null)}><X aria-hidden /></IconButton></div>
      <div className="session-panel-body">
        {active === 'content' && <>
          <AssetLibrary rt={rt} />
          <input className="session-input" type="search" aria-label={copy.search} placeholder={copy.search} value={query} onChange={(event) => setQuery(event.target.value)} />
          <p>{copy.addContent}</p>
          <div className="session-content-grid">
            {demoArt.map(({ icon: Icon, color }, index) => copy.demoItems[index]!.toLowerCase().includes(query.trim().toLowerCase()) &&
              <Button key={copy.demoItems[index]} onClick={() => addDemo(index)} data-testid={index === 0 ? 'add-image' : undefined}>
                <Icon color={color} aria-hidden />{copy.demoItems[index]}
              </Button>)}
          </div>
        </>}
        {active === 'prompt' && <>
          <textarea className="session-input" value={prompt} aria-label={copy.promptPlaceholder} placeholder={copy.promptPlaceholder} onChange={(event) => setPrompt(event.target.value)} />
          <div className="session-panel-actions"><Button variant="primary" disabled={!prompt.trim()} onClick={() => sendPrompt(false)}>{copy.sendPrompt}</Button>
            <Button disabled={!prompt.trim()} onClick={() => sendPrompt(true)}>{copy.sendQuestion}</Button></div>
          <p>{copy.liveAnswer}</p><output data-testid="learner-answer" className="session-input">{typeof liveAnswer === 'string' && liveAnswer ? liveAnswer : '—'}</output>
          {submitted && <p role="status">{widgetCopy.submitted}</p>}
          {question && <Button onClick={() => publish(rt, 'qa_close', { id: question.id })}>{widgetCopy.closeQuestion}</Button>}
          <div className="session-pop-row"><span>{copy.showMeters}</span><Toggle label={copy.showMeters} checked={meters} onCheckedChange={(value) => {
            const board = rt.boardStore.getState();
            const bucket = board.objects.find((object) => object.kind === 'bucket' && board.selectedIds.includes(object.id));
            publish(rt, 'reinforcement', { ...reinforcement, value: reinforcement?.value ?? 0, visible: value, color: bucket?.kind === 'bucket' ? bucket.color : undefined });
          }} /></div>
          {meters && <>
            <label className="session-pop-row">{widgetCopy.practice}<input type="range" min="0" max="100" step="20" value={Number(promptMeter?.value ?? 0)}
              onChange={(event) => publish(rt, 'prompt_meter', { value: event.target.valueAsNumber })} /></label>
            <label className="session-pop-row">{widgetCopy.reinforcement}<input type="range" min="0" max="100" step="20" value={Number(reinforcement?.value ?? 0)}
              onChange={(event) => {
                const board = rt.boardStore.getState();
                const bucket = board.objects.find((object) => object.kind === 'bucket' && board.selectedIds.includes(object.id));
                publish(rt, 'reinforcement', { ...reinforcement, value: event.target.valueAsNumber, visible: true, color: bucket?.kind === 'bucket' ? bucket.color : reinforcement?.color });
              }} /></label>
          </>}
        </>}
      </div>
    </section>}
  </>;
}
