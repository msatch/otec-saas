import { useEffect, useState } from 'react';

export const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

export interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
  clientId?: string;
}

export interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  nonce?: string;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  context?: 'signin' | 'signup' | 'use';
  ux_mode?: 'popup' | 'redirect';
  hd?: string;
  itp_support?: boolean;
}

export interface GoogleButtonConfiguration {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number;
  locale?: string;
}

export interface GoogleAccountsId {
  initialize: (config: GoogleIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GoogleButtonConfiguration) => void;
  prompt: () => void;
  disableAutoSelect: () => void;
  revoke: (hint: string, done: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

export type GisScriptStatus = 'loading' | 'ready' | 'error';

/**
 * Deterministic dynamic loader for Google Identity Services (`https://accounts.google.com/gsi/client`).
 * Never uses deprecated `gapi.auth2` or `setInterval` polling.
 */
export function useGoogleIdentityScript(): GisScriptStatus {
  const [status, setStatus] = useState<GisScriptStatus>(() =>
    typeof window !== 'undefined' && window.google?.accounts?.id ? 'ready' : 'loading',
  );

  useEffect(() => {
    if (window.google?.accounts?.id) {
      setStatus('ready');
      return;
    }

    const handleLoad = () => setStatus('ready');
    const handleError = () => setStatus('error');

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', handleLoad);
      existing.addEventListener('error', handleError);
      return () => {
        existing.removeEventListener('load', handleLoad);
        existing.removeEventListener('error', handleError);
      };
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleError);
    document.head.appendChild(script);

    return () => {
      script.removeEventListener('load', handleLoad);
      script.removeEventListener('error', handleError);
    };
  }, []);

  return status;
}

/** Disables Google One Tap / FedCM automatic re-login on explicit user sign-out. */
export function disableGoogleAutoSelect(): void {
  try {
    window.google?.accounts?.id?.disableAutoSelect();
  } catch {
    // Ignore if GIS script has not loaded on the current page.
  }
}
