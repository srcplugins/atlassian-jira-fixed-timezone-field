// A field context's zone, chosen by a Jira administrator in the context's configuration. Jira
// passes the current configuration here and saves what view.submit sends.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  ErrorMessage,
  Label,
  LoadingButton,
  SectionMessage,
  Select,
  Stack,
  Text,
} from '@forge/react';
import { view } from '@forge/bridge';
import { isRecord, isText } from './shared/response.mjs';
import {
  configurationOf,
  isNamedZone,
  offsetOf,
  type Zone,
  zoneChoices,
  zoneOf,
  zoneTitle,
} from './zone';

const options = zoneChoices().map((zone) => ({ label: zoneTitle(zone), value: zone }));

/**
 * Whether a stored configuration is none at all or a timezone the app offers (anything else
 * shows as its offset, or UTC).
 */
const isKnown = (configuration: unknown) =>
  configuration === undefined ||
  configuration === null ||
  (isRecord(configuration) &&
    (isNamedZone(configuration.zone) ||
      (configuration.zone === undefined &&
        (configuration.offsetMinutes === undefined ||
          configuration.offsetMinutes === offsetOf(configuration)))));

function Config() {
  const [zone, setZone] = useState<Zone | null>(null);
  // The timezone an unrecognized stored configuration shows in, until a zone is saved.
  const [unknown, setUnknown] = useState('');
  const [saving, setSaving] = useState(false);
  // A second click before the render that shows the first save sends nothing more.
  const sending = useRef(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    view
      .getContext()
      .then((context) => {
        const extension: unknown = context.extension;
        const configuration = isRecord(extension) ? extension.configuration : undefined;
        const stored = zoneOf(configuration);
        setUnknown(isKnown(configuration) ? '' : zoneTitle(stored));
        setZone(stored);
      })
      .catch(() => setMessage("The context's configuration couldn't be loaded. Reload the page."));
  }, []);
  if (zone === null)
    return message ? <ErrorMessage>{message}</ErrorMessage> : <Text>Loading…</Text>;

  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    setMessage('');
    try {
      // After a save Jira leaves this screen for the field's contexts page.
      await view.submit({ configuration: configurationOf(zone) });
      setUnknown('');
    } catch (error) {
      setMessage(
        error instanceof Error && isText(error.message, 300) && error.message.trim()
          ? `Jira didn't save the timezone: ${error.message}`
          : "Jira didn't save the timezone. Try again.",
      );
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };
  return (
    <Stack space="space.100">
      {unknown ? (
        <SectionMessage appearance="warning">
          <Text>
            This context's stored timezone isn't one the app offers, so its values show in {unknown}
            . Choose a zone and save it.
          </Text>
        </SectionMessage>
      ) : null}
      <Label labelFor="fixed-timezone-offset">Timezone</Label>
      <Select
        inputId="fixed-timezone-offset"
        options={options}
        value={options.find((option) => option.value === zone)}
        onChange={(option: unknown) => {
          const chosen = options.find((known) => isRecord(option) && known.value === option.value);
          if (chosen) setZone(chosen.value);
        }}
      />
      <Text>
        The work item view, board cards, History, the List view, search, CSV exports and Jira's
        notification emails show this field's values in this zone, and the field's editor takes them
        in it. Bulk edit uses Jira's own date-time picker in each person's profile timezone, and
        editing a value straight in a List view cell uses it in the browser's timezone. A named
        timezone moves between its standard and daylight saving offsets on its region's rules; a UTC
        offset never changes. Changing the zone changes how existing values show; the times they
        record stay the same.
      </Text>
      {message ? <ErrorMessage>{message}</ErrorMessage> : null}
      {/* Loading, not disabled, while it runs, so the pressed button keeps keyboard focus. */}
      <LoadingButton appearance="primary" isLoading={saving} onClick={() => void save()}>
        Save timezone
      </LoadingButton>
    </Stack>
  );
}
ForgeReconciler.render(<Config />);
