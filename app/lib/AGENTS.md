# Browser helpers

Use `browser.ts` for same-origin API calls and separate room and draft credentials. Send credentials in bearer headers, not URLs. Save them as soon as the server issues them so navigating away doesn't discard access. The browser-storage fallback is for this tab's client-side navigation, not account recovery.
