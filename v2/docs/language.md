# Document language

Native documentation authorities may declare the language of authored content.
The declaration works in the existing Node, Python, Rust and `bijux.toml`
authorities, with the same single-authority and unsupported-field checks.

```toml
[docs]
title = "Svensk dokumentation"
language = "sv"
```

The site declaration sets the document language and the default language of its
articles. Without a declaration, the existing English default remains `en`.
Language tags contain at most 64 ASCII letters, digits and hyphens and must be
recognized by `Intl.getCanonicalLocales`; native and front-matter values are
canonicalized. Empty, malformed and unsupported declarations refuse the build.

An article can override its content language in front matter:

```markdown
---
title: English article
language: en
---
# English article
```

An explicitly marked phrase or heading can use a checked HTML language attribute:

```markdown
## <span lang="zh">中文标题</span>
```

Article overrides apply to main content and its title. Authored inline language
attributes retain their valid spelling. Site titles and navigation labels inherit
the site declaration; generated default titles retain their English language.
All-pages labels and plain search results retain their article language. Flattened
search text inherits the article declaration rather than preserving inline spans.

Generated interface text remains English, with explicit language scopes where it
would otherwise inherit another language. This includes navigation, generated
page headings, search status and fallback messages, copy controls, diagram error
messages and redirect fallbacks. Declaring a site language does not translate
these strings or detect the language of authored text.

Diagnostic previews use the language from the existing admitted settings read.
When configuration cannot be resolved, source content has an explicit unknown
language instead of an invented English declaration; valid article overrides
still apply. Generated warnings and fallback tooltips remain English while the
original labels and image alternatives retain their content language. Diagnostic
previews remain incomplete and cannot qualify a build.

Build plans and output identities include the selected language. Existing pinned
renderers keep their original behavior; selecting a changed renderer requires a
fresh build. Language declarations do not establish translation quality or certify
broader accessibility or deployed-site behavior.
