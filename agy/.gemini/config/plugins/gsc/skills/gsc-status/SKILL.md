---
name: gsc-status
description: >-
  Check local Google Search Console plugin configuration status without exposing
  credentials. Use when the user runs /gsc-status or asks if Search Console is configured.
---

Call the `gsc_status` MCP tool and report the configuration status concisely (config file path, allowlisted site count, row/date limits, and any setup error). Never ask for or display service-account credentials.
