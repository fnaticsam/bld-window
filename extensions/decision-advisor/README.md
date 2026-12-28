Offers a single tool-free Fable recommendation for an explicitly selected planning decision.

Off by default. In a trusted project's `.ultimate/settings.json`, set `decisionAdvisorModel` to
`"claude-code/claude-fable-5-2"` to register `decision_advisor` on extension load. This requires a project account routing extension and uses the
existing Claude Code account. Only use it when the project permits sharing the brief with that provider.
Remove the setting to refuse new requests.

Send a sanitized decision ID and numeric version, goal, change, constraints, two to six choices and up to
four evidence references, each with a distinct opaque ID and summary. Confirm `safeForPlanner: true`.
The digest is limited to 8 KiB. No transcript or tools accompany it. Normal tool inputs stay in the
calling conversation. Keep secrets, private data and logs out.

Each conversation can ask once per decision version. An interrupted or uncertain request stays claimed.
A response can suggest a listed choice, request one listed reference or return the question to the owner.
The owner checks the live revision, evidence and approvals before acting. The advisor grants no authority.
