# Draft workspace

- Restore the creator credential before polling status, requesting a preview, or opening the private event stream. An ID is not a credential. Resume interrupted activity streams from the last applied sequence and ignore duplicate events.
- Treat the last validated revision as playable even when a later edit fails or is still running. A playtest position is separate and disposable. Only explicit publication puts a snapshot into the library.
- Show filtered, reader-facing activity from the server. Don't render raw journal records, tool payloads, or model markup.
