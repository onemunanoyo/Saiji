# Saiji v2 release checklist

This branch contains drafts. Building a ZIP does not submit it. Do not tag a development build.

## Package and review

1. Run `npm run ci:safe`, `npm run check:actions`, `npm run typecheck`, `npm run build`, `npm run package:store` and `npm test`. Inspect `release/Saiji-2.0.0-store.zip`, including LICENSE.txt and THIRD_PARTY_NOTICES.txt.
2. Install Chromium with `npx playwright install chromium --no-shell` and run `npm run smoke:chat`. This uses synthetic local pages. Repeat the [acceptance tests](../docs/TEST_PLAN.md) in regular Chrome with the release candidate on YouTube and Twitch. Check live, replay, seeks, navigation, rapid bursts, paid messages, role badges, partial rows, first paint and recovery.
3. Test fresh install and an in-place upgrade from v1 with the same extension ID in separate test profiles. Verify [migration and rollback](../docs/MIGRATION.md), including filter off, lock on, scoped terms, old mutes, cached data, and expiry after restart. Check the update notice and recovery guidance in Japanese, English and Korean. Record unresolved failures before considering release.
4. Review all three listings, capture current screenshots and check the support URL, developer details and [public policy](https://github.com/onemunanoyo/saiji-privacy-policy/blob/main/PRIVACY_POLICY.md). Coordinate the policy update with release. Compare the dashboard disclosures to [PRIVACY.md](../PRIVACY.md) and the packaged privacy.html. Keep v1 disclosures available while v1 is distributed.

## Permission rationale for review

- `storage` keeps filter choices, words, muted identifiers, expiry times and counts locally.
- `alarms` checks for expired automatic mutes.
- `webNavigation` detects history changes in single-page navigation so filters can reattach. The handler acts on supported top-level URLs and does not store browsing history.
- YouTube and Twitch host access allows the content script and early stylesheet to filter comments, including embedded chat frames, and support the optional send lock.

The extension changes only the viewer's local display and input. No account is required by the extension. There is no external model download, cloud classification, analytics or remote code. Filtering can miss posts and can hide legitimate messages. Identical display names may share a mute.
