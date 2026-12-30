# Changelog

User-facing changes in each released version of Fixed Timezone Field for Jira.

## 1.0.0 (unreleased)

- **Fixed timezone date and time field.** A custom field type whose value shows in the timezone chosen for its field context, with the timezone named, on the work item, on board cards, in History, List view, search results, Jira notification emails and CSV exports (as text).
- **Timezone per field context.** Administrators choose one of 11 named timezones with daylight saving, or a fixed offset from UTC-12:00 to UTC+14:00 in 15-minute steps, on the context's configuration screen. UTC is the default.
- **Editor in the field's timezone.** On the work item (including one opened from a board or the List view), on Create and on transition screens, the date and time are entered in the field's timezone and stored as that instant. Times skipped by daylight saving are rejected, and a repeated time uses its first occurrence.
- **Leaves the value alone when it can't load.** If the field's timezone can't be loaded, or Jira is busy, the editor says so and confirming or cancelling it changes nothing.
