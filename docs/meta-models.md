# Meta models in Pi

`pi/.pi/agent/models.json` adds Muse Wonder Full to Pi's built-in Meta provider.
It reuses `/login meta` credentials; no credentials belong in the model config.
Activate it with `stow -d ~/dotfiles -t ~ pi` if it is not already linked.

In Pi, run `/reload`, then `/model meta/muse-wonder-full-1.0`.
Add that model ID in `/scoped-models` to include it in Ctrl+P cycling.

## Why a custom entry?

Pi 1.3.0 bundles regular `muse-wonder-1.0` but not the separate Full variant.
On 2026-10-16, Meta's authenticated `GET /v1/models` listed
`muse-wonder-full-1.0`, and a small `POST /v1/responses` request succeeded using
this machine's Meta subscription credentials. Setting regular Wonder's reasoning
effort to `max` does not select Full.

Meta documents Full as subscription-only on Power Usage and Maximum Usage, not
as a pay-as-you-go model. Availability depends on your account. The custom entry
uses the Standard-mode ID, not `muse-wonder-full-1.0-contributor`.

The context window is 1,048,576 tokens. The configured 131,072-token output cap
is a conservative limit reused from Pi's regular Wonder entry, not a verified
maximum for Full. Reasoning levels mirror regular Wonder; `low` was smoke-tested.
The zero token-cost metadata avoids inventing unpublished pay-as-you-go rates:
Pi's cost display does **not** account for subscription fees or usage allowances.

References:

- https://dev.meta.ai/docs/models#muse-wonder
- https://dev.meta.ai/docs/pricing-rate-limits

Once Pi includes Full in its catalog, remove this custom entry so it no longer
overrides upstream metadata.
