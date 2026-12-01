import { useNavigate } from 'react-router-dom';
import { Armchair, ArrowRight } from 'lucide-react';
import { useApp } from '../lib/store.jsx';
import { useCall } from '../lib/call.jsx';

/**
 * Shown on every signed-in screen. One click: go to the Table and sit down immediately.
 */
export default function JoinTableButton({ compact = false, fab = false }) {
  const { table } = useApp();
  const { inCall, join, joining } = useCall();
  const navigate = useNavigate();
  const count = table.people?.length || 0;

  const onClick = () => {
    navigate('/table');
    if (!inCall) join();
  };

  if (fab) {
    return (
      <button className={`join-fab ${table.live ? 'live' : ''} ${inCall ? 'in' : ''}`} onClick={onClick} aria-label="Join the Table">
        <span className="join-fab-ring" />
        <Armchair size={24} />
        {count > 0 && <b className="join-fab-count">{count}</b>}
      </button>
    );
  }

  const sub = inCall ? 'You are seated' : table.live ? `${count} at the table · live now` : 'Nobody seated yet';
  return (
    <button className={`join-table ${table.live ? 'live' : ''} ${inCall ? 'in' : ''} ${compact ? 'compact' : ''}`} onClick={onClick} disabled={joining}>
      <span className="jt-border" />
      <span className="jt-icon">
        <Armchair size={compact ? 18 : 20} />
        {table.live && <i className="jt-pulse" />}
      </span>
      <span className="jt-text">
        <strong>{joining ? 'Pulling up a chair…' : inCall ? 'Return to Table' : 'Join the Table'}</strong>
        {!compact && <small>{sub}</small>}
      </span>
      <ArrowRight size={16} className="jt-arrow" />
    </button>
  );
}
