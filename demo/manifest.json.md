```json
{
  "manifest_version": 3,
  "name": "터주 시연판 · 성능 평가 전",
  "version": "0.1.8",
  "permissions": [
    "storage",
    "offscreen",
    "tabs",
    "tts"
  ],
  "host_permissions": [
    "https://chatgpt.com/*"
  ],
  "action": {
    "default_popup": "site_settings.html",
    "default_title": "터주 시연판 · 성능 평가 전",
    "default_icon": {
      "16": "icons/icon16.png",
      "32": "icons/icon32.png"
    }
  },
  "background": {
    "service_worker": "worker.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": [
        "https://chatgpt.com/*"
      ],
      "css": [
        "site_hide.css"
      ],
      "js": [
        "site_output_content.js",
        "site_native_input_content.js"
      ],
      "run_at": "document_start"
    }
  ],
  "incognito": "split",
  "content_security_policy": {
    "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
  },
  "web_accessible_resources": [
    {
      "resources": [
        "demo_scenarios.json",
        "site_copy.html",
        "site_copy.js"
      ],
      "matches": [
        "https://chatgpt.com/*"
      ],
      "use_dynamic_url": true
    }
  ],
  "icons": {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```
