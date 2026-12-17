# Bilibili Comment Filter

**Language: [中文](README.zh-CN.md) | English**

A Tampermonkey userscript for the Bilibili website. It filters top-level comments and nested replies by user level, keywords, usernames, @ mentions, emoji, and comment length.

![Bilibili Comment Filter interface screenshot](assets/project-screenshot.webp)

## Current Version

**v1.0.0** — First public release.

- [Install the userscript](Bilibili_Comment_Filter.user.js)
- [Download from GitHub Releases](https://github.com/nuyizhilu/bilibili-comment-filter-by-keyword-level/releases)

## Features

- **User-level filtering:** Toggle Lv0–Lv6 individually, including the Lv6 lightning-badge level.
- **Keyword filtering:** Match at the beginning, anywhere in the text, or at the end. Select comment text to add a blocked keyword quickly.
- **Multiple filters:** Block specified usernames, @ mentions, selected emoji, and short comments based on Chinese-character count.
- **Main-comment pre-filtering:** Watches newly rendered Bilibili comment nodes, including Shadow DOM content, and processes them in batches to reduce the brief appearance of comments that should be hidden.
- **On-demand nested-reply filtering:** Replies are not preloaded or counted in the background. Filtering starts only when you expand a reply thread.
- **Nested-reply pagination:** Displays matching replies in pages of 10 and requests reply pages sequentially to avoid bursts of concurrent requests.
- **Hide empty reply controls:** The expand control is hidden after checking the thread if every reply is filtered out.
- **Caching and retry:** Replies fetched during the current page session are cached; failed requests can be retried.
- **Floating filter panel:** Adjust filtering rules on the page and re-check comments that have already loaded.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open [Bilibili_Comment_Filter.user.js](Bilibili_Comment_Filter.user.js).
3. Click **Raw** on the GitHub file page. Tampermonkey should offer to install the script. Alternatively, copy the complete script into Tampermonkey's “Create a new script” editor and save it.
4. Open or refresh a Bilibili page and check for the floating filter panel on the left.

## Customization

The `BCF_CONFIG` object near the top of the script defines the default rules used on first installation:

- `banMap`: default blocked keywords.
- `banUser`: usernames to block.
- `banEmoji`: emoji alt text to block.
- `banAt`: @-mention rules to block.
- `minChineseChars`: minimum number of Chinese characters in a comment; set to `0` to disable.
- `banExpand`: whether to block all note/expanded content.

Some settings can also be changed in the floating panel. Panel settings are stored in the browser's local storage.

## How Nested Replies Load

- Replies are not prefetched in the background. Processing starts only after you expand a thread.
- Reply data is requested sequentially, and matching replies are displayed 10 per page.
- If every reply in a thread is filtered, the script must check through the final API page before it can confirm that the expand control should be hidden. This may take a little time.
- Reply data comes from the endpoints used by the Bilibili website. Changes to those endpoints or page components may require an update.

## Privacy and Permissions

- The userscript uses `@grant none` and does not request additional Tampermonkey GM permissions.
- When loading replies on demand, it requests data from `api.bilibili.com` using the current Bilibili login session.
- The script does not upload comment content to a third-party server.
- Filtering rules are stored in the browser's local storage. They may need to be configured again after clearing site data or changing browsers.

## Known Limitations

- Bilibili may change its web components, Shadow DOM structure, or API at any time; permanent compatibility cannot be guaranteed.
- Main-comment pre-filtering depends on the user-level and comment-text information exposed by the page components, so a brief flash may still occur in some page states.
- Nested-reply pagination depends on internal properties and rendering methods of Bilibili's current reply component. Compatibility should be monitored during use.
- Component structures may differ between video, dynamic, and personal-space pages.

## Reporting Issues

When reporting a problem, include your browser version, the type of Bilibili page, reproduction steps, and any console errors beginning with `[B站评论过滤]`. Do not publish cookies, SESSDATA, or other login credentials.

## License

This project is released under the **MIT License**. Retain the license notice when redistributing or modifying the project.
