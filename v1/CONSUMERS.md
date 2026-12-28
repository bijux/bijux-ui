# MkDocs source inventory

On 27 December 2026, the default branches of the accessible, non-archived
`bijux` repositories were checked for a managed `.bijux/shared/bijux-docs`
tree and a documentation or standards pin. The following repositories had
both a managed tree and an MkDocs configuration. The pins identify their
declared Std sources; they do not establish that a site is deployed or that
the installed tree has been independently validated against the pin.

| Repository | Declared documentation or fallback standards pin |
| --- | --- |
| [bijux.github.io](https://github.com/bijux/bijux.github.io) | `9ad8ad4b915ba64f26efc8bc367dee54e32512c5` |
| [bijux-pollenomics](https://github.com/bijux/bijux-pollenomics) | `0a6b2ac346c3662b58cc00099820637dfa58afd9` |
| [bijux-masterclass](https://github.com/bijux/bijux-masterclass) | `1dd957829b1f102abce1f306f65be5370f989482` |
| [bijux-core](https://github.com/bijux/bijux-core) | `2f0d96ccaf8d00dc3683f02c7f36c25b5a37a2b6` |
| [bijux-atlas](https://github.com/bijux/bijux-atlas), [bijux-canon](https://github.com/bijux/bijux-canon), [bijux-genomics](https://github.com/bijux/bijux-genomics), [bijux-gnss](https://github.com/bijux/bijux-gnss), [bijux-phylogenetics](https://github.com/bijux/bijux-phylogenetics), [bijux-proteomics](https://github.com/bijux/bijux-proteomics) | `4e179df9b665edcb00f68bdfb5907b4ff2021e2d` |

The dated inventory also recorded a direct `shared/bijux-docs` tree in
[bijux-std](https://github.com/bijux/bijux-std). `bijux-ui-github-pilot` had an
MkDocs configuration without either inspected shared-tree path.

A historical private qualification fixture also used a direct shared tree. Its
exact source and recovery mapping remains with the private fixture owner; it is
not a public UI adoption or release qualification.

These roles and any other source or deployment paths require separate
verification. This inventory does not authorize changes to those repositories
or removal of historical Std pins.
