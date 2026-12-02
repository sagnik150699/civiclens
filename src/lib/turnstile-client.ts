import { TURNSTILE_SITE_KEY } from '@/lib/site';

/**
 * Browser half of the bot check. Nothing here runs on page load: the Turnstile
 * script is fetched the first time a form is sent, so crawlers and readers get
 * the plain page and only sending a report or signing in is checked.
 *
 * `humanToken(action)` resolves with a fresh single-use token for that action.
 * The server verifies it; this code decides nothing.
 */

export type HumanCheckAction = 'report' | 'login';

/** The form field the server reads the token from. */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

type TurnstileWidgetId = string;

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      execution: 'render' | 'execute';
      appearance: 'always' | 'execute' | 'interaction-only';
      callback: (token: string) => void;
      'error-callback': (code?: string) => boolean | void;
      'expired-callback': () => void;
      'timeout-callback': () => void;
    }
  ) => TurnstileWidgetId;
  execute: (widgetId: TurnstileWidgetId) => void;
  reset: (widgetId: TurnstileWidgetId) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const CHALLENGE_TIMEOUT_MS = 120_000;

type Waiting = { resolve: (token: string) => void; reject: (reason: Error) => void };

let scriptPromise: Promise<TurnstileApi> | null = null;
const widgets = new Map<HumanCheckAction, TurnstileWidgetId>();
const waiting = new Map<HumanCheckAction, Waiting>();

function loadScript(): Promise<TurnstileApi> {
  if (!scriptPromise) {
    scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
      if (window.turnstile) {
        resolve(window.turnstile);
        return;
      }
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.turnstile) resolve(window.turnstile);
        else reject(new Error('Turnstile did not initialise'));
      };
      script.onerror = () => reject(new Error('Turnstile script failed to load'));
      document.head.appendChild(script);
    }).catch((error) => {
      scriptPromise = null;
      throw error;
    });
  }
  return scriptPromise;
}

function settle(action: HumanCheckAction, error: Error | null, token?: string): void {
  const pending = waiting.get(action);
  waiting.delete(action);
  if (!pending) return;
  if (error || !token) pending.reject(error ?? new Error('No Turnstile token'));
  else pending.resolve(token);
}

function containerFor(action: HumanCheckAction): HTMLElement {
  const id = `human-check-${action}`;
  const existing = document.getElementById(id);
  if (existing) return existing;
  // The widget stays invisible unless Cloudflare needs the visitor to tick a
  // box; then it appears here, above the page, without moving the layout.
  const container = document.createElement('div');
  container.id = id;
  container.style.cssText =
    'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483000;max-width:calc(100vw - 16px);';
  document.body.appendChild(container);
  return container;
}

async function requestToken(action: HumanCheckAction): Promise<string> {
  const turnstile = await loadScript();

  let widgetId = widgets.get(action);
  if (widgetId === undefined) {
    widgetId = turnstile.render(containerFor(action), {
      sitekey: TURNSTILE_SITE_KEY,
      action,
      execution: 'execute',
      appearance: 'interaction-only',
      callback: (token) => settle(action, null, token),
      'error-callback': (code) => {
        settle(action, new Error(`Turnstile error ${code ?? ''}`.trim()));
        return true;
      },
      'expired-callback': () => settle(action, new Error('Turnstile token expired')),
      'timeout-callback': () => settle(action, new Error('Turnstile challenge timed out')),
    });
    widgets.set(action, widgetId);
  } else {
    // Tokens are single-use: clear the last one before asking again.
    turnstile.reset(widgetId);
  }

  const id = widgetId;
  return new Promise<string>((resolve, reject) => {
    const timer = window.setTimeout(
      () => settle(action, new Error('Turnstile challenge timed out')),
      CHALLENGE_TIMEOUT_MS
    );
    waiting.set(action, {
      resolve: (token) => {
        window.clearTimeout(timer);
        resolve(token);
      },
      reject: (reason) => {
        window.clearTimeout(timer);
        reject(reason);
      },
    });
    turnstile.execute(id);
  });
}

/**
 * A fresh token for one attempt at the given action.
 *
 * Resolves with the token, with an empty string where the check is not
 * configured (local development and tests; the server applies the same rule
 * and refuses in production instead of skipping), or with null when the check
 * could not be completed.
 */
export async function humanToken(action: HumanCheckAction): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (!TURNSTILE_SITE_KEY) return '';
  if (waiting.has(action)) return null;
  try {
    return await requestToken(action);
  } catch {
    return null;
  }
}
