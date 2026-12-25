import { useState } from 'react';
import { attackOdds, isHidden, type Card, type PlayerView } from '@shield/engine';
import { CARD_H, isPortrait, slotPos, deckPos, discardPos, seatLayouts, type SeatLayout, type Vec3 } from '../game/layout';
import { LOCAL_ID, useGame, type Popup } from '../game/store';
import { useAnchor } from '../three/anchors';
import { lifeCards } from '../game/lifeCards';
import { armsUrl } from '../game/heraldry';
import { cardUrl } from '../three/textures';
import { getLang, t } from './i18n';
import { useLang } from './prefs';
import { useTargetNumbers } from './Hud';
import { IconAttack, IconCharge, IconClose, IconLifeSwap, IconOut, IconShieldValue, IconSwapShield } from './icons';

export function Anchored({ pos, className, children, onClick, title }: { pos: Vec3; className?: string; children: React.ReactNode; onClick?: () => void; title?: string }) {
  const ref = useAnchor(pos);
  return (
    <div ref={ref} className={`anchored ${className ?? ''}`} onClick={onClick} title={title}>
      {children}
    </div>
  );
}

/** What an attack on this player is worth, from public information only (engine, odds.ts). */
function AttackPreview({ target }: { target: string }) {
  const shown = useGame((s) => s.shown);
  const odds = shown && attackOdds(shown, target);
  if (!odds) return null;
  const pct = Math.round(odds.pierce * 100);
  return (
    <span className="target-preview attack" title={t('preview.hint')}>
      <b>{t('preview.pierce', { n: pct })}</b>
      <span className="preview-more">
        {odds.kill >= 0.005 ? t('preview.kill', { n: Math.round(odds.kill * 100) }) : t('preview.damage', { n: odds.damage.toLocaleString(getLang(), { maximumFractionDigits: 1 }) })}
      </span>
    </span>
  );
}

/** The sum of an attack, card by card, against the shield it meets. */
function ClashPanel() {
  const clash = useGame((s) => s.clash);
  const shown = useGame((s) => s.shown);
  if (!clash || !shown) return null;
  const at = (id: string) => shown.players.findIndex((p) => p.id === id);
  const a = at(clash.attacker);
  const b = at(clash.target);
  if (a < 0 || b < 0) return null;
  return (
    <div className={`clash ${clash.outcome ?? ''}`} aria-hidden>
      <img src={armsUrl(a)} alt="" />
      <span className="clash-side attack">
        <span className="clash-name">{shown.players[a]!.name}</span>
        <span className="clash-sum">
          {clash.parts.length > 1 && <small>{clash.parts.join(' + ')} =</small>}
          <b key={clash.attack}>{clash.parts.length ? clash.attack : '…'}</b>
        </span>
      </span>
      <span className="clash-side shield">
        <span className="clash-name">{shown.players[b]!.name}</span>
        <span className="clash-sum">
          <b key={String(clash.shield)}>{clash.shield ?? '?'}</b>
        </span>
      </span>
      <img src={armsUrl(b)} alt="" />
    </div>
  );
}

function SeatBadge({ player, seat }: { player: PlayerView; seat: SeatLayout }) {
  const ov = useGame((s) => s.ov);
  const focus = useGame((s) => s.focus);
  const targeting = useGame((s) => s.targeting);
  const pickTarget = useGame((s) => s.pickTarget);

  const isLocal = player.id === LOCAL_ID;
  const dealing = useGame((s) => s.dealing);
  const bonus = useGame((s) => s.hpBonus[player.id] ?? 0);
  const hp = dealing ? player.life.reduce((t, c) => t + c.rank, 0) + (player.life.length === 2 ? bonus : 0) : (ov.hp[player.id] ?? player.hp);
  const out = !dealing && (player.eliminated || hp <= 0);
  const active = focus === player.id && !out;
  const targetable = !!targeting && !isLocal && !out;
  const shield = ov.shieldCard[player.id] ?? player.shield;
  const shieldValue = shield && !isHidden(shield) && shield.rank >= 0 ? shield.rank : '?';
  const pos: Vec3 = [isPortrait() && isLocal ? 0 : seat.pos[0], 0, seat.pos[2] + (CARD_H / 2) * seat.scale + 0.36];
  const number = useTargetNumbers().get(player.id);

  return (
    <Anchored
      pos={pos}
      className={['seat-badge', isLocal ? 'local' : '', active ? 'active' : '', out ? 'out' : '', targetable ? `target ${targeting}` : ''].join(' ')}
      onClick={() => targetable && pickTarget(player.id)}
    >
      <span className={`hp-seal ${hp <= 5 && !out && !dealing ? 'low' : ''}`} title="HP">
        {out ? <IconOut /> : dealing && hp === 0 ? '–' : hp}
      </span>
      <span className="plate-body">
        <span className="seat-name">
          {targetable && number !== undefined && <span className="target-key">{number}</span>}
          {player.name}
        </span>
        <span className="seat-meta">
          <span className="chip shield" title={t('chip.shield')}>
            <IconShieldValue />
            {shieldValue}
          </span>
          <span className="chip charge" title={t('chip.charge')}>
            <IconCharge />
            {player.chargeCount}
          </span>
          <span className={`chip life ${player.lifeSwapUsed ? 'used' : ''}`} title={player.lifeSwapUsed ? t('chip.lifeUsed') : t('chip.lifeFree')}>
            <IconLifeSwap />
          </span>
        </span>
      </span>
      {targetable &&
        (targeting === 'attack' ? (
          <AttackPreview target={player.id} />
        ) : (
          <span className={`target-preview ${targeting}`}>{t('preview.shield', { shield: shieldValue })}</span>
        ))}
    </Anchored>
  );
}

/** Phone opponent tile (Figma "Opponent Tile"): mini life cards, name, HP, shield value, charge. */
function OpponentTile({ player, index, seat, onInspect }: { player: PlayerView; index: number; seat: SeatLayout; onInspect: (id: string) => void }) {
  const ov = useGame((s) => s.ov);
  const focus = useGame((s) => s.focus);
  const targeting = useGame((s) => s.targeting);
  const pickTarget = useGame((s) => s.pickTarget);
  const dealing = useGame((s) => s.dealing);
  const bonus = useGame((s) => s.hpBonus[player.id] ?? 0);
  const hp = dealing ? player.life.reduce((t, c) => t + c.rank, 0) + (player.life.length === 2 ? bonus : 0) : (ov.hp[player.id] ?? player.hp);
  const out = !dealing && (player.eliminated || hp <= 0);
  const active = focus === player.id && !out;
  const targetable = !!targeting && !out;
  const shield = ov.shieldCard[player.id] ?? player.shield;
  const shieldValue = shield && !isHidden(shield) && shield.rank >= 0 ? shield.rank : '?';
  const life = ov.hideLife[player.id] ? [] : dealing ? player.life : lifeCards(player.life, hp);
  return (
    <Anchored
      pos={seat.pos}
      className={['tile', active ? 'active' : '', out ? 'out' : '', targetable ? `target ${targeting}` : ''].join(' ')}
      onClick={() => (targetable ? pickTarget(player.id) : onInspect(player.id))}
    >
      <span className="tile-top">
        <span className="tile-cards">
          {life.map((c, i) => (
            <img key={c.id} src={cardUrl(c)} alt="" style={{ transform: `rotate(${i ? 7 : -7}deg)`, left: i * 11, top: i ? 1 : 0 }} />
          ))}
        </span>
        <span className={`hp-seal tile-seal ${hp <= 5 && !out && !dealing ? 'low' : ''}`}>
          {out ? <IconOut /> : dealing && hp === 0 ? '–' : hp}
        </span>
      </span>
      <span className="tile-name">
        <img className="tile-arms" src={armsUrl(index)} alt="" />
        {player.name}
      </span>
      {targetable && targeting === 'attack' && <AttackPreview target={player.id} />}
      <span className="tile-chips">
        <span className="chip shield" title={t('chip.shield')}>
          <IconShieldValue />
          {shieldValue}
        </span>
        <span className="chip charge" title={t('chip.charge')}>
          <IconCharge />
          {player.chargeCount}
        </span>
        <span className={`chip life ${player.lifeSwapUsed ? 'used' : ''}`} title={player.lifeSwapUsed ? t('chip.lifeUsed') : t('chip.lifeFree')}>
          <IconLifeSwap />
        </span>
      </span>
    </Anchored>
  );
}

/** Blue tag pinned on a table seat's shield card, so a face-up shield never reads as a life card. */
function ShieldTag({ player, seat }: { player: PlayerView; seat: SeatLayout }) {
  const ov = useGame((s) => s.ov);
  const shield = ov.shieldCard[player.id] ?? player.shield;
  if (!shield || ov.hideShield[player.id] || player.eliminated) return null;
  const [x, , z] = slotPos(seat, 'shield');
  // Your own self-chosen shield: you see it, the others don't yet.
  const secret = player.shieldPrivate && !ov.shieldCard[player.id];
  return (
    <Anchored
      pos={[x, 0.1, z - 0.62 * seat.scale]}
      className={`shield-tag ${isHidden(shield) ? 'hidden' : ''} ${secret ? 'secret' : ''}`}
      title={secret ? t('seat.shieldSecretHint') : undefined}
    >
      <IconShieldValue />
      {isHidden(shield) ? t('seat.shield') : secret ? t('seat.shieldSecret', { n: shield.rank < 0 ? '?' : shield.rank }) : `${t('seat.shield')} ${shield.rank}`}
    </Anchored>
  );
}

/** "×N" counter on a table seat's charge pile. */
function ChargeCount({ player, seat }: { player: PlayerView; seat: SeatLayout }) {
  const hidden = useGame((s) => s.ov.hideCharge[player.id]);
  if (hidden || player.chargeCount === 0 || player.eliminated) return null;
  const [x, , z] = slotPos(seat, 'charge', player.chargeCount);
  return (
    <Anchored pos={[x + 0.3 * seat.scale, 0.1, z - 0.22 * seat.scale]} className="charge-count">
      ×{player.chargeCount}
    </Anchored>
  );
}

function PopupView({ p }: { p: Popup }) {
  return (
    <Anchored pos={p.pos} className="popup-anchor">
      <div className={`popup ${p.kind}`}>
        <div className="popup-text">{p.text}</div>
        {p.sub && <div className="popup-sub">{p.sub}</div>}
      </div>
    </Anchored>
  );
}

function PlayerInspector({ player, onClose }: { player: PlayerView; onClose: () => void }) {
  const ov = useGame((s) => s.ov);
  const shown = useGame((s) => s.shown);
  const busy = useGame((s) => s.busy);
  const queued = useGame((s) => s.queue.length);
  const legal = useGame((s) => s.legal);
  const send = useGame((s) => s.send);
  const hp = ov.hp[player.id] ?? player.hp;
  const out = player.eliminated || hp <= 0;
  const shield = ov.shieldCard[player.id] ?? player.shield;
  const shieldKnown = shield && !isHidden(shield) && shield.rank >= 0;
  const life = lifeCards(player.life, hp);
  const myTurn = !!shown && shown.current === LOCAL_ID && !busy && queued === 0 && shown.phase === 'action';
  const canAttack = myTurn && !out && legal.some((c) => c.type === 'act' && c.action.type === 'attack' && c.action.target === player.id);
  const canSwap = myTurn && !out && legal.some((c) => c.type === 'act' && c.action.type === 'shieldOther' && c.action.target === player.id);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal inspector-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={player.name}>
        <div className="modal-head">
          <div className="inspector-title">
            <span className={`hp-seal ${hp <= 5 && !out ? 'low' : ''}`}>{out ? <IconOut /> : hp}</span>
            <h2>{player.name}</h2>
          </div>
          <button className="icon-btn small" onClick={onClose} aria-label={t('settings.close')}>
            <IconClose />
          </button>
        </div>
        <div className="inspector-cards">
          {life.map((c) => (
            <img key={c.id} className="inspector-card-img life-frame" src={cardUrl(c)} alt="" />
          ))}
          {shield && (
            <img
              className="inspector-card-img shield-frame"
              src={shieldKnown ? cardUrl(shield) : `${import.meta.env.BASE_URL}cards/back.webp`}
              alt=""
            />
          )}
        </div>
        <div className="inspector-stats">
          <div className="chip shield">
            <IconShieldValue />
            {shieldKnown ? t('inspect.shieldKnown', { n: shield.rank }) : t('inspect.shieldHidden')}
          </div>
          <div className="chip charge">
            <IconCharge />
            {t('inspect.chargeCount', { n: player.chargeCount })}
          </div>
          <div className={`chip life ${player.lifeSwapUsed ? 'used' : ''}`}>
            <IconLifeSwap />
            {player.lifeSwapUsed ? t('chip.lifeUsed') : t('chip.lifeFree')}
          </div>
        </div>
        {(canAttack || canSwap) && (
          <div className="inspector-actions">
            {canAttack && (
              <button
                className="act attack"
                onClick={() => {
                  onClose();
                  send({ type: 'act', action: { type: 'attack', target: player.id } });
                }}
              >
                <span className="act-icon">
                  <IconAttack />
                </span>
                <span className="act-name">{t('act.attack')}</span>
                <span className="act-sub">{player.name}</span>
              </button>
            )}
            {canSwap && (
              <button
                className="act other"
                onClick={() => {
                  onClose();
                  send({ type: 'act', action: { type: 'shieldOther', target: player.id } });
                }}
              >
                <span className="act-icon">
                  <IconSwapShield />
                </span>
                <span className="act-name">{t('act.other')}</span>
                <span className="act-sub">{player.name}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function DiscardInspector({ cards, onClose }: { cards: Card[]; onClose: () => void }) {
  const recent = [...cards].reverse();
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal inspector-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('inspect.discardTitle', { n: cards.length })}>
        <div className="modal-head">
          <h2>{t('inspect.discardTitle', { n: cards.length })}</h2>
          <button className="icon-btn small" onClick={onClose} aria-label={t('settings.close')}>
            <IconClose />
          </button>
        </div>
        {recent.length === 0 ? (
          <div className="chat-empty">{t('inspect.discardEmpty')}</div>
        ) : (
          <div className="discard-grid">
            {recent.map((c, i) => (
              <img key={`${c.id}-${i}`} className="inspector-card-img" src={cardUrl(c)} alt="" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Screen-space labels that follow the 3D table: seat badges, pile counts, popups. */
export function Overlay() {
  useLang();
  const shown = useGame((s) => s.shown);
  useGame((s) => s.portrait);
  const ov = useGame((s) => s.ov);
  const popups = useGame((s) => s.popups);
  const dueling = useGame((s) => !!s.clash);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  if (!shown) return null;
  const localIndex = Math.max(0, shown.players.findIndex((p) => p.id === LOCAL_ID));
  const layouts = seatLayouts(shown.players.length, localIndex);
  const deckCount = Math.max(0, shown.deckCount + ov.deckDelta);
  const discardCount = ov.discardCount ?? shown.discard.length;
  const inspected = inspectId ? shown.players.find((p) => p.id === inspectId) : null;
  return (
    <div className={`overlay ${dueling ? 'dueling' : ''}`}>
      {shown.players.map((p, i) =>
        layouts[i]!.tile ? (
          <OpponentTile key={p.id} player={p} index={i} seat={layouts[i]!} onInspect={setInspectId} />
        ) : (
          <span key={p.id}>
            <SeatBadge player={p} seat={layouts[i]!} />
            <ShieldTag player={p} seat={layouts[i]!} />
            <ChargeCount player={p} seat={layouts[i]!} />
          </span>
        ),
      )}
      <Anchored pos={[deckPos()[0], 0, deckPos()[2] + 0.82]} className="pile-label">
        {t('seat.deck', { n: deckCount })}
      </Anchored>
      <Anchored pos={[discardPos()[0], 0, discardPos()[2] + 0.82]} className="pile-label clickable" onClick={() => setDiscardOpen(true)}>
        {t('seat.discard', { n: discardCount })}
      </Anchored>
      <ClashPanel />
      {popups.map((p) => (
        <PopupView key={p.id} p={p} />
      ))}
      {inspected && <PlayerInspector player={inspected} onClose={() => setInspectId(null)} />}
      {discardOpen && <DiscardInspector cards={shown.discard} onClose={() => setDiscardOpen(false)} />}
    </div>
  );
}
