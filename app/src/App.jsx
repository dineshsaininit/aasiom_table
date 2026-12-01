import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useApp } from './lib/store.jsx';
import { Sidebar, MobileNav, CallPill } from './components/Nav.jsx';
import { Toasts, Spinner } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Chat from './pages/Chat.jsx';
import Documents from './pages/Documents.jsx';
import TablePage from './pages/Table.jsx';
import Discussions from './pages/Discussions.jsx';
import DiscussionDetail from './pages/DiscussionDetail.jsx';
import Members from './pages/Members.jsx';
import Settings from './pages/Settings.jsx';

function Backdrop() {
  return (
    <div className="backdrop" aria-hidden>
      <span className="aurora a1" />
      <span className="aurora a2" />
      <span className="aurora a3" />
      <span className="grid-dots" />
    </div>
  );
}

export default function App() {
  const { user, booting, bootError, cancelBoot } = useApp();
  const location = useLocation();

  if (booting)
    return (
      <>
        <Backdrop />
        <div className="boot">
          <img src="./icon.svg" alt="" />
          <Spinner size={22} />
          {bootError && (
            <>
              <p className="muted center" style={{ maxWidth: 360 }}>
                {bootError} Retrying…
              </p>
              <button className="btn ghost sm" onClick={cancelBoot}>
                Use a different server
              </button>
            </>
          )}
        </div>
      </>
    );

  if (!user)
    return (
      <>
        <Backdrop />
        <Login />
        <Toasts />
      </>
    );

  const onTable = location.pathname === '/table';
  return (
    <>
      <Backdrop />
      <div className={`shell ${onTable ? 'on-table' : ''}`}>
        <Sidebar />
        <main className="main">
          <div className="drag-region titlebar" />
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/chat/:id" element={<Chat />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/table" element={<TablePage />} />
            <Route path="/discussions" element={<Discussions />} />
            <Route path="/discussions/:id" element={<DiscussionDetail />} />
            <Route path="/members" element={<Members />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        {!onTable && <MobileNav />}
      </div>
      {!onTable && <CallPill />}
      <Toasts />
    </>
  );
}
