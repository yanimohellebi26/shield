import { Component, type ReactNode } from 'react';
import { useGame } from '../game/store';
import { t } from './i18n';
import { Modal } from './Modals';
import { useLang } from './prefs';

/** The table needs WebGL 2 (three.js has no other renderer). Asked once: the answer does not change. */
let webgl: boolean | undefined;
export function hasWebgl(): boolean {
  if (webgl === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl = !!gl;
    // Browsers allow few contexts at a time: leave this one to the table.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return webgl;
}

/** Shown in place of the table when it cannot be drawn. */
export function NoTable({ reason }: { reason: 'webgl' | 'crash' }) {
  useLang();
  const back = useGame((s) => s.backToLobby);
  return (
    <Modal title={t(`noTable.${reason}`)} onClose={back}>
      <img className="no-table" src="/art/share.jpg" alt={t('noTable.picture')} width={1200} height={630} />
      <p>{t(`noTable.${reason}Note`)}</p>
      <button className="primary" onClick={back}>
        {t('net.backToMenu')}
      </button>
    </Modal>
  );
}

/** An error while drawing the table leads back to the menu instead of a blank page. */
export class TableBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <NoTable reason="crash" /> : this.props.children;
  }
}
