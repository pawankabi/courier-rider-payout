import { Capacitor } from '@capacitor/core';

/**
 * Opens an external URL (WhatsApp, tel:, mailto:, public ledger link) safely
 * on both Android Capacitor WebView and standard web browsers without being
 * blocked by WebView popup restrictions.
 */
export function openExternalLinkSafely(url: string): void {
  if (!url) return;
  try {
    const isNative = Capacitor.isNativePlatform();
    const isCustomScheme =
      url.startsWith('whatsapp:') ||
      url.startsWith('upi:') ||
      url.startsWith('tel:') ||
      url.startsWith('sms:') ||
      url.startsWith('mailto:');

    if (isNative || isCustomScheme) {
      const a = document.createElement('a');
      a.href = url;
      if (!isCustomScheme) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          document.body.removeChild(a);
        } catch {
          // ignore
        }
      }, 200);
      return;
    }

    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        document.body.removeChild(a);
      } catch {
        // ignore
      }
    }, 200);
  } catch {
    try {
      window.location.href = url;
    } catch {
      // ignore
    }
  }
}
