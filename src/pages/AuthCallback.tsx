import React, { useEffect } from 'react';
import { updateMetaDescription } from '../lib/utils';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { consumePendingAuthRedirect, normalizeAuthRedirectPath } from '../lib/authRedirect';
import {
  clearPendingAgentSetup,
  readPendingAgentSetup,
} from '../lib/setup/onboarding';
import { reportHandledError } from '../lib/errorReporting';

const AuthCallback: React.FC = () => {
  const navigate = useNavigate();
  const { search } = useLocation();
  const requestedRedirect = normalizeAuthRedirectPath(new URLSearchParams(search).get('redirect'));

  useEffect(() => {
    document.title = 'Authentication Callback | Boltcall';
    updateMetaDescription('Authentication callback page. Processing your login and sending you to the right Boltcall next step.');
  }, []);

  useEffect(() => {
    let cancelled = false;
    const handleAuthCallback = async () => {
      try {
        // Get the session from the URL hash
        const { data: { session }, error } = await supabase.auth.getSession();

        if (cancelled) return;
        if (error) {
          console.error('Auth callback error:', error);
          reportHandledError('AuthCallback: getSession error', error);
          navigate('/login?authError=callback');
          return;
        }

        if (session) {
          const userId = session.user.id;
          const pendingSetup = readPendingAgentSetup(userId);
          const savedRedirect = consumePendingAuthRedirect(session.user.email ?? null);
          const pendingAuthRedirect = requestedRedirect || savedRedirect;
          if (pendingAuthRedirect && pendingAuthRedirect !== '/setup') {
            navigate(pendingAuthRedirect, { replace: true });
            return;
          }

          // Check if user has completed setup
          const { data: workspace, error: workspaceError } = await supabase
            .from('workspaces')
            .select('setup_completed')
            .eq('user_id', userId)
            .maybeSingle();

          if (cancelled) return;
          if (workspaceError) {
            // Transient DB/RLS error — do NOT treat as "no profile" (would send an
            // existing user to /setup or re-run provisioning). Dashboard is safe:
            // ProtectedRoute re-checks the profile once the DB recovers.
            console.error('Auth callback workspace check failed:', workspaceError);
            navigate(pendingAuthRedirect || '/dashboard', { replace: true });
            return;
          }

          if (!workspace?.setup_completed && pendingSetup) {
            navigate('/setup/loading', { replace: true });
            return;
          }

          if (workspace?.setup_completed) clearPendingAgentSetup(userId);
          navigate(workspace?.setup_completed ? '/dashboard' : '/setup', { replace: true });
        } else {
          navigate('/login');
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Error handling auth callback:', error);
        reportHandledError('AuthCallback: unhandled', error);
        navigate('/login?authError=callback');
      }
    };

    void handleAuthCallback();
    return () => { cancelled = true; };
  }, [navigate, requestedRedirect]);

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
        <p className="text-gray-600">Completing authentication...</p>
      </div>
    </div>
  );
};

export default AuthCallback;
