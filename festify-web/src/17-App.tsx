import { useState } from 'react';
import LandingPage from './components/LandingPage';
import AdminDashboardView from './components/AdminDashboardView';
import StudentUserView from './components/StudentUserView';
import PwaInstallPrompt from './components/PwaInstallPrompt';
import LoginModal from './components/LoginModal';

type Mode = 'landing' | 'admin' | 'user';
const MODE_KEY = 'festify_mode';

// Restore the signed-in view after a full reload (token must still exist).
function initialMode(): Mode {
  try {
    const m = sessionStorage.getItem(MODE_KEY);
    if ((m === 'admin' || m === 'user') && localStorage.getItem('festify_token')) {
      return m;
    }
  } catch {}
  return 'landing';
}

export default function App() {
  const [currentMode] = useState<Mode>(initialMode);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginInitialMode, setLoginInitialMode] = useState<'login' | 'signup'>('login');

  // Switch views through a full reload. Unmounting the landing page in the same
  // commit that mounts the dashboard crashes React's commit phase
  // (NotFoundError: removeChild) and leaves a blank page; a reload remounts
  // cleanly and also keeps the signed-in view across refreshes.
  const goToMode = (mode: Mode) => {
    try {
      if (mode === 'landing') {
        sessionStorage.removeItem(MODE_KEY);
      } else {
        sessionStorage.setItem(MODE_KEY, mode);
      }
    } catch {}
    window.location.reload();
  };

  return (
    <>
      {currentMode === 'landing' && (
        <LandingPage
          onOpenAdmin={() => { setLoginInitialMode('login'); setShowLoginModal(true); }}
          onOpenUserSide={() => { setLoginInitialMode('signup'); setShowLoginModal(true); }}
        />
      )}

      {currentMode === 'admin' && (
        <AdminDashboardView onBackToLanding={() => goToMode('landing')} />
      )}

      {currentMode === 'user' && (
        <StudentUserView
          onBackToLanding={() => goToMode('landing')}
          onOpenAdmin={() => goToMode('admin')}
        />
      )}

      <PwaInstallPrompt />
      <LoginModal
        isOpen={showLoginModal}
        initialMode={loginInitialMode}
        onClose={() => setShowLoginModal(false)}
        onSuccess={(mode) => {
          setShowLoginModal(false);
          goToMode(mode);
        }}
      />
    </>
  );
}
