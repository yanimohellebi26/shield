import { useEffect, useState } from 'react';
import { isHidden } from '@shield/engine';
import { isPortrait, seatLayouts, slotPos, type SeatLayout, type Vec3 } from '../game/layout';
import { LOCAL_ID, useGame } from '../game/store';
import { Anchored } from './Overlay';
import { t } from './i18n';
import { useLang } from './prefs';

type Tip = 'life' | 'shield' | 'foes' | 'first' | 'charged' | 'aim' | 'weak' | 'low' | 'wait';
/** Read one after the other before the first move. */
const INTRO: Tip[] = ['life', 'shield', 'foes'];

/**
 * The guided first game: one sentence at a time, about what is on the table right now.
 * It never plays for the person and never blocks a move.
 */
export function Coach() {
  useLang();
  const on = useGame((s) => s.coach);
  const shown = useGame((s) => s.shown);
  const busy = useGame((s) => s.busy || s.queue.length > 0 || s.dealing);
  const targeting = useGame((s) => s.targeting);
  const legal = useGame((s) => s.legal);
  const [step, setStep] = useState(0);
  const [seen, setSeen] = useState<Tip[]>([]);
  const me = shown?.players.find((p) => p.id === LOCAL_ID);

  let tip: Tip | null = null;
  const mine = !!shown && shown.current === LOCAL_ID && shown.phase === 'action' && !busy;
  if (on && shown && me && !me.eliminated && shown.phase !== 'over') {
    const known = me.shield && !isHidden(me.shield) && !me.shieldPrivate ? me.shield.rank : null;
    if (mine && step < INTRO.length) tip = INTRO[step]!;
    else if (mine && targeting) tip = 'aim';
    else if (mine && legal.some((c) => c.type === 'lifeSwap')) tip = 'low';
    else if (mine && known !== null && known >= 0 && known < 6) tip = 'weak';
    else if (mine && me.chargeCount > 0) tip = 'charged';
    else if (mine && !seen.includes('first')) tip = 'first';
    else if (!mine && !busy && !seen.includes('wait')) tip = 'wait';
  }
  // Each reminder is given twice at most, then the player is on their own.
  const [count, setCount] = useState<Partial<Record<Tip, number>>>({});
  const key = tip && `${tip}${shown?.turn}`;
  useEffect(() => {
    if (!tip) return;
    setCount((c) => ({ ...c, [tip!]: (c[tip!] ?? 0) + 1 }));
    if (tip === 'first' || tip === 'wait') return () => setSeen((s) => [...s, tip!]);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!tip || !shown || !me || (count[tip] ?? 0) > 2) return null;

  const at = shown.players.findIndex((p) => p.id === LOCAL_ID);
  const seats = seatLayouts(shown.players.length, at);
  const place = (seat: SeatLayout, slot: 'life1' | 'shield' | 'charge'): Vec3 => (seat.tile ? seat.pos : slotPos(seat, slot));
  const marks: Vec3[] =
    tip === 'life' || tip === 'low'
      ? [place(seats[at]!, 'life1')]
      : tip === 'shield' || tip === 'weak'
        ? [place(seats[at]!, 'shield')]
        : tip === 'charged'
          ? [place(seats[at]!, 'charge')]
          : tip === 'foes'
            ? seats.filter((_, i) => i !== at).map((s) => place(s, 'shield'))
            : [];
  const shieldRank = me.shield && !isHidden(me.shield) ? me.shield.rank : 0;
  const intro = step < INTRO.length && mine;
  return (
    <>
      {marks.map((m, i) => (
        <Anchored key={i} pos={[m[0], isPortrait() ? 0 : 0.3, m[2] - 0.45]} className="coach-mark">
          <span />
        </Anchored>
      ))}
      <div className={`coach ${intro ? 'intro' : ''}`} role="status">
        <p>{t(`coach.${tip}`, { hp: me.hp, n: shieldRank })}</p>
        {intro && (
          <button className="primary" onClick={() => setStep(step + 1)}>
            {t('coach.next')}
          </button>
        )}
        <button className="coach-stop" onClick={() => useGame.setState({ coach: false })}>
          {t('coach.stop')}
        </button>
      </div>
    </>
  );
}
