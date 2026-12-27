# Documentation reader qualification

The native reader provides page and heading search, keyboard navigation, a
no-script all-pages index and focusable horizontal scrolling for Markdown
tables. The index is built only from admitted pages; a heading result uses its
encoded generated anchor. Search requires JavaScript and currently matches words
in page text or headings rather than ranking semantic relevance.

## Selected reader tasks

The reduced Hub sample at revision `85651619bfb80388d0f3da94524d249fdbf56c93`
and the Canon development pages at `23607380b62f0fc8cb7137d0ebcedf773b57026b`
were built and checked at `/preview/` in isolation. The Hub sample omits the
original plugins, theme, redirects and other assets. The Canon sample contains
selected pages, not its whole documentation site. Neither is a deployed site.

In Chromium, Firefox and WebKit at 1280 × 800 and 320 × 640, the checks searched
for the Hub heading “Choose Your Route” and the Canon heading “Exclusive
Responsibilities”, opened the heading result, and exercised browser history and
reload. The checks also exercised keyboard focus, system light and dark color
preferences, reduced-motion preference and the no-script all-pages fallback.
A separate wide-table fixture checked keyboard scrolling without widening the
mobile page. Search controls cover missing or malformed indexes, no results and
excluded content; the heading index includes only admitted pages.

Visual inspection of local Chromium desktop and mobile screenshots found that
wide table columns were initially compressed into unreadable fragments. The
updated layout gives tables a minimum readable width, shows a mobile scroll
hint and keeps the scroll region keyboard-focusable. Wide tables still require
horizontal scrolling; code blocks can also scroll horizontally. This is a
bounded inspection of selected pages, not accessibility certification. Screen
readers, touch devices, other browsers, contrast conformance and the full
production Hub were not independently assessed. Owner inspection remains a
separate subsequent review.
