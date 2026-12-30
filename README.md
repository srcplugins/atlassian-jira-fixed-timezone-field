# Fixed Timezone Field for Jira

[![Check](https://github.com/srcplugins/atlassian-jira-fixed-timezone-field/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/srcplugins/atlassian-jira-fixed-timezone-field/actions/workflows/check.yml?query=branch%3Amain)

**One agreed time, shown in one timezone.**

Set a change window in New York time or a release cut-off in UTC. On the work item, everyone sees the date, time and timezone your team chose.

## Features

- **Show the agreed time.** A value such as `2026-12-01 09:00 New York (UTC-05:00)` appears on the work item, on board cards, in History, List view, search results and Jira notification emails. CSV exports contain the formatted value as text.
- **Choose a timezone per field context.** Select one of 11 named timezones with daylight saving, or a fixed offset from UTC-12:00 to UTC+14:00 in 15-minute steps. UTC is the default. Changing the timezone changes the display and preserves the stored instant.
- **Enter a time in the field's timezone.** Use the editor on the work item, including one opened from a board or the List view, or on Create and transition screens. Entries use minute precision. The editor rejects times skipped by daylight saving and uses the first occurrence of a repeated time.
- **Search and sort by date.** Jira stores a native date-time for JQL, sorting and REST. Convert date-time literals in JQL to your Jira profile timezone before searching.

Bulk edit and editing a value straight in a List view cell use Jira's own picker. In bulk edit, enter the time in your Jira profile timezone; in a List view cell, in your browser's timezone. The field then shows that moment in its own timezone. The Jira mobile app and the Jira Service Management customer portal are unsupported.

Use the field in company-managed or team-managed Software and Business spaces, or on the Jira Service Management agent's work item view. Team-managed spaces use the field's global context.

## Changes to Jira

- **Install.** Jira adds the **Fixed timezone date and time** custom field type. An administrator chooses which fields to create and where to put them.
- **Set up.** In **Custom fields**, create a field of this type and add it to the relevant screens. On its context, open **Edit custom field config**, choose **Timezone** and select **Save timezone**. In a team-managed space, a space admin adds the field under **Space settings → Fields**.
- **Edit.** Jira saves the field value as the person editing.
- **Uninstall.** All fields of this type and their values disappear from work items, search, JQL and REST. Atlassian documents that reinstalling within 30 days restores them with their values and timezones; after that they are lost.

## Permissions

| Scope                                             | Purpose                                                                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `read:jira-work`                                  | Check that the person editing the field can browse the work item or space before the editor loads its zone. |
| `read:custom-field-contextual-configuration:jira` | Read the timezone chosen for the field's context, which Jira lets only the app and Jira administrators read. |

The editor checks your access to the work item or, on Create, the space. It then reads the context timezone as the app. Jira renders the display value directly.

Creating a field and configuring its timezone require **Administer Jira**. Adding it to a team-managed space requires **Administer spaces**. Viewing requires **Browse spaces** and editing a work item's value requires **Edit work items**.

## Data

Jira stores each field value as a date-time and the timezone in the field context. The app has no separate storage, declares no external network access and logs no field content. The app adds no Rovo agent or action; Rovo reads the field through Jira like any date-time field.

## Support

For questions, bug reports, or feature requests, email **support@srcplugins.com** or open an issue on [**GitHub**](https://github.com/srcplugins/atlassian-jira-fixed-timezone-field/issues).

## License

Licensed under the [Apache License 2.0](LICENSE.md).

Third-party components and licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
