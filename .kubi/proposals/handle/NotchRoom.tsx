import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Composer } from '../../../web/src/components/Composer';
import { MachineRail } from '../../../web/src/components/MachineRail';
import { RailTab } from '../../../web/src/components/RailTab';
import { Transcript } from '../../../web/src/components/Transcript';
import { ASK_ANSWERED_EVENTS, ASK_ANSWERED_SESSION, askStore } from '../../asks';
import { DesignCanvas } from '../../designPane';
import { StoreOverrides } from '../../mocks/store';
import './notch.css';

/*
 * Design only: how the message box and the notch share the corner while the
 * projects panel is hidden and the chat is open beside the Design pane. The
 * notch keeps its place in every version. The app has 'over'; its composer goes
 * compact by itself in a chat this narrow.
 */
export type Room = 'now' | 'beside' | 'corner' | 'over' | 'slim';

export function NotchRoom({ room = 'now', chatWidth = 440, width = 900, height = 620 }: { room?: Room; chatWidth?: number; width?: number; height?: number }) {
  const [chat, setChat] = useState(true);
  useEffect(() => setChat(true), [room]);
  const id = ASK_ANSWERED_SESSION.id;
  const store = useMemo(
    () => ({
      ...askStore(ASK_ANSWERED_SESSION, ASK_ANSWERED_EVENTS),
      designSession: id,
      chatHidden: (chat ? {} : { [id]: true }) as Record<string, true>,
      setProjectsHidden: () => {},
      setChatHidden: () => setChat(true),
    }),
    [chat, id],
  );
  return (
    <StoreOverrides value={store as never}>
      <div className="nr-window" data-room={room} style={{ width, height, '--lines-viewport': `${height}px` } as CSSProperties}>
        <div className="nr-rail">
          <MachineRail />
          <RailTab projects />
        </div>
        <div className="nr-card">
          {chat && (
            <div className="nr-chat" style={{ width: chatWidth }}>
              <Transcript sessionId={id} events={ASK_ANSWERED_EVENTS} />
              <Composer session={ASK_ANSWERED_SESSION} />
            </div>
          )}
          {chat && <button type="button" className="nr-edge" aria-label="Hide the chat" onClick={() => setChat(false)} />}
          <div className="nr-canvas">
            <DesignCanvas />
          </div>
        </div>
      </div>
    </StoreOverrides>
  );
}
