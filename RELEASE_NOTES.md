# Bilibili Comment Filter v1.0.0

First public release of the Bilibili Comment Filter userscript.

## Highlights

- Filter top-level comments by user level, keywords, username, @ mentions, emoji, and minimum Chinese-character count.
- Pre-filter newly rendered main comments to reduce unwanted comment flashes.
- Filter nested replies only when a thread is expanded.
- Display matching nested replies 10 per page, using sequential requests.
- Hide the reply expand control when all replies in a thread are filtered out.
- Floating settings panel, session caching, and retry support.

## Installation

Install the userscript with Tampermonkey using the `Bilibili_Comment_Filter.user.js` file or download the ZIP asset attached to this release.

## Notes

Bilibili may change its web page components or APIs. Compatibility may need to be updated when those changes occur.
