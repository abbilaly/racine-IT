"use client";

import { useShop } from "@/lib/shop-store";
import { whatsAppLink } from "@/lib/quotes";

/**
 * WhatsApp contact shortcut.
 *
 * Renders nothing until `store_settings.whatsapp_number` holds a real number:
 * there is no placeholder link and no invented contact detail. Until the owner
 * sets the number the storefront shows no WhatsApp action at all.
 */
export default function WhatsAppButton() {
  const { settings } = useShop();
  const href = whatsAppLink(settings.whatsappNumber, "Hello, I have a question about an AB Tech product.");
  if (!href) return null;

  return (
    <a
      className="wa-fab"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Contact us on WhatsApp"
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">
        <path d="M12.04 2c-5.5 0-9.97 4.47-9.97 9.97 0 1.76.46 3.42 1.27 4.86L2 22l5.31-1.39a9.9 9.9 0 0 0 4.73 1.2h.01c5.5 0 9.97-4.47 9.97-9.97 0-2.66-1.04-5.17-2.92-7.05A9.9 9.9 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.1.81.83-3.03-.2-.31a8.18 8.18 0 0 1-1.25-4.32c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.55-3.7 8.17-8.27 8.17Zm4.52-6.12c-.25-.13-1.47-.72-1.7-.8-.23-.09-.4-.13-.56.12-.17.25-.64.8-.79.96-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.24-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.39.11-.51.11-.11.25-.29.37-.44.12-.14.17-.25.25-.41.08-.17.04-.31-.03-.44-.06-.12-.56-1.35-.77-1.85-.2-.48-.41-.42-.56-.43h-.48c-.16 0-.42.06-.64.31-.22.25-.84.82-.84 2s.86 2.32.98 2.48c.12.17 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.58.18 1.1.16 1.52.1.46-.07 1.47-.6 1.68-1.19.21-.58.21-1.08.15-1.19-.06-.11-.23-.17-.48-.29Z" />
      </svg>
    </a>
  );
}
