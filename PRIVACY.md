# Gloamward Privacy Policy

Gloamward is **100% local-first**.

- **Zero External Network Exfiltration:** Gloamward never transmits prompts, assistant responses, uploaded files, cookies, or page content over the internet.
- **Local-Only Storage:**
  - Browser extension settings, per-platform quota buckets, and active tab states are stored locally in `chrome.storage.local` and `chrome.storage.session`.
  - Shared browser + CLI telemetry is stored locally on your machine at `~/.gloamward/telemetry.json`.
- **Read-Only DOM Observation:** The content script reads only lightweight DOM metadata (text lengths, attachment chip counts, model/effort labels, and visible rate-limit notices) without mutating host pages or intercepting network requests.
